const Message = require("../models/Message");
const Room = require("../models/Room");
const Voice = require("../models/Voice");
const Attachment = require("../models/Attachment");
const User = require("../models/User");
const mongoose = require("mongoose");
const { canSendToRoom } = require("../services/roomPermissions");
const { chatRoom, userRoom } = require("../config/socketRooms");

exports.notificationReply = async (req, res) => {
  const roomName = String(req.body?.room || "").trim();
  const text = String(req.body?.text || "").trim();
  if (!roomName || !text || text.length > 2000) return res.status(400).json({ error: "Enter a message first." });
  const room = await Room.findOne({ roomName });
  const uid = String(req.user._id);
  if (!room || !room.members.some((id) => String(id) === uid) || (room.bannedMembers || []).some((id) => String(id) === uid)) return res.status(403).json({ error: "You don't have access to that chat." });
  if (!canSendToRoom(room, uid) || (room.isDirect && room.requestStatus && room.requestStatus !== "accepted")) return res.status(403).json({ error: "You cannot send a reply to this chat." });
  if (room.isDirect) {
    const peerId = room.members.find((id) => String(id) !== uid);
    const [peer, sender] = await Promise.all([User.findById(peerId).select("blockedUsers isDeleted"), User.findById(req.user._id).select("blockedUsers")]);
    if (!peer || peer.isDeleted || (peer.blockedUsers || []).some((id) => String(id) === uid) || (sender?.blockedUsers || []).some((id) => String(id) === String(peerId))) return res.status(403).json({ error: "This chat is unavailable." });
  }
  const message = await Message.create({ room: roomName, user: req.user.username, userId: req.user._id, text, timestamp: new Date(), readBy: [req.user._id], deliveredTo: [] });
  const io = req.app.get("io");
  io?.to(chatRoom(roomName)).emit("message", message);
  room.members.filter((id) => String(id) !== uid).forEach((id) => io?.to(userRoom(id)).emit("message", message));
  req.app.get("sendPush")?.(room, req.user._id);
  res.status(201).json({ message });
};

exports.forwardMessage = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id) || typeof req.body?.room !== "string") return res.status(400).json({ error: "Choose a valid message and chat." });
  const clientMessageId = String(req.body?.clientMessageId || "");
  if (!/^[a-zA-Z0-9-]{1,80}$/.test(clientMessageId)) return res.status(400).json({ error: "Invalid forwarding request." });
  const session = await mongoose.startSession();
  let forwarded, target, alreadyForwarded = false;
  try {
    await session.withTransaction(async () => {
      const original = await Message.findById(req.params.id).session(session);
      if (!original || original.deleted || original.system || (req.user.hiddenMessages || []).some((id) => String(id) === String(original._id))) { const e = new Error("That message is no longer available."); e.status = 404; throw e; }
      const source = await Room.findOne({ roomName: original.room }).session(session);
      target = await Room.findOne({ roomName: req.body.room }).session(session);
      const uid = String(req.user._id);
      const allowed = (room) => room && room.members.some((id) => String(id) === uid) && !(room.bannedMembers || []).some((id) => String(id) === uid) && (!room.isDirect || !room.requestStatus || room.requestStatus === "accepted");
      const cleared = (req.user.clearedRooms || []).find((entry) => entry.room === original.room)?.clearedAt;
      if (!allowed(source) || !allowed(target) || (cleared && new Date(original.timestamp) <= new Date(cleared))) { const e = new Error("This chat or message is unavailable."); e.status = 403; throw e; }
      if (!canSendToRoom(target, uid)) { const e = new Error("You cannot send messages in this group."); e.status = 403; throw e; }
      if (target.isDirect) {
        const peerId = target.members.find((id) => String(id) !== uid);
        const peer = await User.findById(peerId).session(session);
        if (!peer || peer.isDeleted || (peer.blockedUsers || []).some((id) => String(id) === uid) || (req.user.blockedUsers || []).some((id) => String(id) === String(peerId))) { const e = new Error(!peer || peer.isDeleted ? "This account has been deleted." : (req.user.blockedUsers || []).some((id) => String(id) === String(peerId)) ? "You blocked this user. Unblock them to send messages." : "This user blocked you. You can't send messages."); e.status = 403; throw e; }
      }
      const existing = await Message.findOne({ userId: req.user._id, clientMessageId }).session(session);
      if (existing) {
        if (existing.room !== target.roomName || !existing.forwarded) { const e = new Error("This forwarding request conflicts with another message."); e.status = 409; throw e; }
        forwarded = existing; alreadyForwarded = true; return;
      }
      const data = { room: target.roomName, user: req.user.username, userId: req.user._id, originUserId: original.originUserId || original.userId, clientMessageId, text: original.text || "", forwarded: true, readBy: [req.user._id], deliveredTo: [] };
      if (original.attachment?.id) {
        const file = await Attachment.findOne({ _id: original.attachment.id, room: original.room }).session(session);
        if (!file) { const e = new Error("The file is no longer available."); e.status = 404; throw e; }
        const [copy] = await Attachment.create([{ room: target.roomName, userId: req.user._id, data: file.data, name: file.name, mimeType: file.mimeType, size: file.size }], { session });
        data.attachment = { id: copy._id, name: copy.name, mimeType: copy.mimeType, size: copy.size };
      } else if (original.voice?.id) {
        const voice = await Voice.findOne({ _id: original.voice.id, room: original.room }).session(session);
        if (!voice) { const e = new Error("The voice message is no longer available."); e.status = 404; throw e; }
        const [copy] = await Voice.create([{ room: target.roomName, userId: req.user._id, data: voice.data, mimeType: voice.mimeType, size: voice.size }], { session });
        data.voice = { id: copy._id, duration: original.voice.duration, mimeType: voice.mimeType };
      }
      [forwarded] = await Message.create([data], { session });
    });
    if (!alreadyForwarded) req.app.get("deliverForward")?.(target, forwarded, req.user._id);
    res.json({ message: forwarded });
  } catch (error) {
    console.error("Forward failed:", error.message);
    res.status(error.status || 503).json({ error: error.status ? error.message : "Couldn't forward this message. Please try again." });
  } finally { await session.endSession(); }
};

exports.hideMessage = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: "Invalid message." });
  const message = await Message.findById(req.params.id);
  const room = message && await Room.findOne({ roomName: message.room });
  if (!room || !room.members.some((id) => String(id) === String(req.user._id)) || (room.bannedMembers || []).some((id) => String(id) === String(req.user._id)) || (room.isDirect && room.requestStatus && room.requestStatus !== "accepted")) return res.status(403).json({ error: "Message unavailable." });
  await User.updateOne({ _id: req.user._id }, { $addToSet: { hiddenMessages: message._id } });
  req.app.get("io")?.to(`user:${req.user._id}`).emit("messageHidden", { messageId: String(message._id), room: message.room });
  res.json({ success: true });
};

// List only files from conversations and history this account can still see.
exports.listStorage = async (req, res) => {
  const rooms = await Room.find({ members: req.user._id, bannedMembers: { $ne: req.user._id }, requestStatus: { $nin: ["pending", "declined", "cancelled"] } }).select("roomName").lean();
  const cleared = new Map((req.user.clearedRooms || []).map((entry) => [entry.room, entry.clearedAt]));
  const accessible = rooms.map(({ roomName }) => ({ room: roomName, ...(cleared.has(roomName) ? { timestamp: { $gt: cleared.get(roomName) } } : {}) }));
  if (!accessible.length) return res.json({ files: [] });
  const messages = await Message.find({ $and: [{ $or: accessible }, { $or: [{ "attachment.id": { $exists: true, $ne: null } }, { "voice.id": { $exists: true, $ne: null } }] }], _id: { $nin: req.user.hiddenMessages || [] }, deleted: { $ne: true } }).select("room user userId timestamp attachment voice").sort({ timestamp: -1 }).lean();
  const voiceIds = messages.filter((message) => message.voice?.id).map((message) => message.voice.id);
  const voices = voiceIds.length ? await Voice.find({ _id: { $in: voiceIds } }).select("size").lean() : [];
  const sizes = new Map(voices.map((voice) => [String(voice._id), voice.size || 0]));
  res.json({ files: messages.map((message) => ({ id: message._id, room: message.room, sender: message.user, senderId: message.userId, timestamp: message.timestamp, fileId: message.attachment?.id || message.voice?.id, name: message.attachment?.name || "Voice message", size: message.attachment?.id ? (message.attachment.size || 0) : (sizes.get(String(message.voice?.id)) || 0), type: message.attachment?.id ? "attachment" : "voice" })) });
};

exports.searchMessages = async (req, res) => {
  try {
    const term = String(req.query.q || "").trim().slice(0, 100);
    if (!term) return res.json({ messages: [] });
    const rooms = await Room.find({ members: req.user._id, bannedMembers: { $ne: req.user._id }, requestStatus: { $nin: ["pending", "declined", "cancelled"] } }).select("roomName").lean();
    const cleared = new Map((req.user.clearedRooms || []).map((item) => [item.room, item.clearedAt]));
    const accessible = rooms.map(({ roomName }) => ({ room: roomName, ...(cleared.has(roomName) ? { timestamp: { $gt: cleared.get(roomName) } } : {}) }));
    if (!accessible.length) return res.json({ messages: [] });
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const conditions = [{ $or: accessible }];
    if (req.query.before) {
      const [timestamp, id, extra] = String(req.query.before).split("|");
      const date = new Date(timestamp);
      if (extra !== undefined || !mongoose.isValidObjectId(id) || !timestamp || Number.isNaN(date.getTime())) return res.status(400).json({ error: "Invalid search cursor." });
      conditions.push({ $or: [{ timestamp: { $lt: date } }, { timestamp: date, _id: { $lt: new mongoose.Types.ObjectId(id) } }] });
    }
    const rows = await Message.find({ $and: conditions, _id: { $nin: req.user.hiddenMessages || [] }, deleted: { $ne: true }, text: { $regex: escaped, $options: "i" } }).select("room user text timestamp").sort({ timestamp: -1, _id: -1 }).limit(51).lean();
    const messages = rows.slice(0, 50);
    const last = messages[messages.length - 1];
    const nextCursor = rows.length > 50 && last?.timestamp ? `${new Date(last.timestamp).toISOString()}|${last._id}` : null;
    res.json({ messages, nextCursor });
  } catch { res.status(500).json({ error: "Couldn't search messages." }); }
};

// Logic to get messages by room
exports.getMessages = async (req, res, next) => {
  const room = req.params.room;
  try {
    const roomInfo = await Room.findOne({ roomName: room });
    if (!roomInfo || !roomInfo.members.some((id) => String(id) === String(req.user._id)) || (roomInfo.bannedMembers || []).some((id) => String(id) === String(req.user._id)) || (roomInfo.isDirect && roomInfo.requestStatus && roomInfo.requestStatus !== "accepted")) return res.status(403).json({ error: "Chat unavailable." });
    // `lean` skips Mongoose document hydration; chats only need plain JSON and
    // this noticeably shortens room-open time on mobile.
    const clearedAt = (req.user.clearedRooms || []).find((entry) => entry.room === room)?.clearedAt;
    const query = { room };
    if (clearedAt) query.timestamp = { $gt: clearedAt };
    const messages = await Message.find(query).sort({ timestamp: 1 }).lean();
    const hidden = new Set((req.user.hiddenMessages || []).map(String));
    res.json(messages.map((message) => {
      if (hidden.has(String(message._id))) return { _id: message._id, room: message.room, user: message.user, userId: message.userId, timestamp: message.timestamp, deleted: true };
      return message.replyTo?.id && hidden.has(String(message.replyTo.id)) ? { ...message, replyTo: { ...message.replyTo, user: "", text: "Message deleted" } } : message;
    }));
  } catch (error) {
    console.error("Error fetching messages:", error);
    res.status(500).json({ error: "Error fetching messages" });
  }
};

const visibleMediaMessage = async (user, room, field, id) => {
  const clearedAt = (user.clearedRooms || []).find((entry) => entry.room === room)?.clearedAt;
  return Message.exists({ room, [field]: id, deleted: { $ne: true }, _id: { $nin: user.hiddenMessages || [] }, ...(clearedAt && { timestamp: { $gt: clearedAt } }) });
};

// Streams one voice message's audio, only to people who can access its room.
exports.getVoice = async (req, res) => {
  try {
    const voice = await Voice.findById(req.params.id);
    if (!voice) return res.status(404).json({ error: "Voice message not found." });
    const room = await Room.findOne({ roomName: voice.room });
    if (!room || !room.members.some((id) => String(id) === String(req.user._id)) || (room.bannedMembers || []).some((id) => String(id) === String(req.user._id)) || (room.isDirect && room.requestStatus && room.requestStatus !== "accepted")) {
      return res.status(403).json({ error: "Chat unavailable." });
    }
    if (!(await visibleMediaMessage(req.user, voice.room, "voice.id", voice._id))) return res.status(404).json({ error: "Voice message not found." });
    res.set({ "Content-Type": voice.mimeType, "Cache-Control": "private, max-age=86400" });
    res.send(voice.data);
  } catch (error) {
    console.error("Error fetching voice message:", error);
    res.status(500).json({ error: "Error fetching voice message" });
  }
};

exports.getAttachment = async (req, res) => {
  try {
    const attachment = await Attachment.findById(req.params.id);
    if (!attachment) return res.status(404).json({ error: "File not found." });
    const room = await Room.findOne({ roomName: attachment.room });
    if (!room || !room.members.some((id) => String(id) === String(req.user._id)) || (room.bannedMembers || []).some((id) => String(id) === String(req.user._id)) || (room.isDirect && room.requestStatus && room.requestStatus !== "accepted")) return res.status(403).json({ error: "Chat unavailable." });
    if (!(await visibleMediaMessage(req.user, attachment.room, "attachment.id", attachment._id))) return res.status(404).json({ error: "File not found." });
    const safeName = attachment.name.replace(/[\\"\r\n]/g, "_");
    res.set({ "Content-Type": attachment.mimeType, "Content-Length": attachment.size, "Content-Disposition": `inline; filename="${safeName}"`, "Cache-Control": "private, max-age=86400", "X-Content-Type-Options": "nosniff" });
    res.send(attachment.data);
  } catch (error) {
    console.error("Error fetching attachment:", error);
    res.status(500).json({ error: "Error fetching file" });
  }
};
