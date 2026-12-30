const Message = require("../models/Message");
const Room = require("../models/Room");
const Voice = require("../models/Voice");
const Attachment = require("../models/Attachment");
const User = require("../models/User");
const mongoose = require("mongoose");
const { canReadRoom } = require("../services/roomPermissions");
const { logError } = require("../services/safeLog");
const { dispatchMessageCommand } = require("./messageCommandController");
const { parseMessageCommand } = require("../services/messageCommandInput");
const { createHash, randomUUID } = require("node:crypto");
const { thumbnail } = require("../services/mediaPreview");

async function legacyCommand(req, res, body) {
  try {
    const { message, replay } = await dispatchMessageCommand(req.app, req.user, await parseMessageCommand({ ...body, protocol: req.body?.protocol }));
    if (body.kind === "text" && !replay) res.status(201);
    return res.json({ message });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    throw error;
  }
}

exports.notificationReply = (req, res) => legacyCommand(req, res, {
  id: req.body?.clientMessageId ?? randomUUID(), room: String(req.body?.room || "").trim(), text: req.body?.text, kind: "text",
  replyToId: req.body?.replyToId,
});

exports.forwardMessage = (req, res) => legacyCommand(req, res, {
  id: req.body?.clientMessageId, room: req.body?.room, targetId: req.params.id, kind: "forward",
});

exports.hideMessage = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: "Invalid message." });
  const message = await Message.findById(req.params.id);
  const room = message && await Room.findOne({ roomName: message.room });
  if (!canReadRoom(room, req.user._id)) return res.status(403).json({ error: "Message unavailable." });
  await User.updateOne({ _id: req.user._id }, { $addToSet: { hiddenMessages: message._id } });
  req.app.get("io")?.to(`user:${req.user._id}`).emit("messageHidden", { messageId: String(message._id), room: message.room });
  res.json({ success: true });
};

exports.listStorage = async (req, res) => {
  const { limit, before } = req.query || {};
  const paged = limit !== undefined || before !== undefined;
  const scope = `storage:${req.user._id}`;
  const cursor = before === undefined ? null : parseHistoryCursor(scope, before);
  if ((limit !== undefined && !validHistoryLimit(limit)) || (before !== undefined && !cursor))
    return res.status(400).json({ error: "Invalid storage cursor or limit." });
  const rooms = await Room.find({ members: req.user._id, bannedMembers: { $ne: req.user._id }, requestStatus: { $nin: ["pending", "declined", "cancelled"] } }).select("roomName").lean();
  const cleared = new Map((req.user.clearedRooms || []).map((entry) => [entry.room, entry.clearedAt]));
  const accessible = rooms.map(({ roomName }) => ({ room: roomName, ...(cleared.has(roomName) ? { timestamp: { $gt: cleared.get(roomName) } } : {}) }));
  if (!accessible.length) return res.json({ files: [], ...(paged && { nextCursor: null }) });
  const filters = [{ $or: accessible }, { $or: [{ "attachment.id": { $ne: null } }, { "voice.id": { $ne: null } }] }];
  if (cursor) filters.push(historyBoundary(cursor, -1));
  const query = Message.find({ $and: filters, _id: { $nin: req.user.hiddenMessages || [] }, deleted: { $ne: true } })
    .select("room user userId timestamp attachment voice").sort({ timestamp: -1, _id: -1 });
  const pageSize = Number(limit ?? 40);
  if (paged) query.limit(pageSize + 1);
  const rows = await query.lean();
  const messages = paged ? rows.slice(0, pageSize) : rows;
  const voiceIds = messages.filter((message) => message.voice?.id).map((message) => message.voice.id);
  const voices = voiceIds.length ? await Voice.find({ _id: { $in: voiceIds } }).select("size").lean() : [];
  const sizes = new Map(voices.map((voice) => [String(voice._id), voice.size || 0]));
  const files = messages.map((message) => ({ id: message._id, room: message.room, sender: message.user, senderId: message.userId, timestamp: message.timestamp, fileId: message.attachment?.id || message.voice?.id, name: message.attachment?.name || "Voice message", size: message.attachment?.id ? (message.attachment.size || 0) : (sizes.get(String(message.voice?.id)) || 0), type: message.attachment?.id ? "attachment" : "voice" }));
  return res.json({ files, ...(paged && { nextCursor: rows.length > pageSize ? historyCursor(scope, messages.at(-1)) : null }) });
};

exports.searchMessages = async (req, res) => {
  try {
    const term = String(req.query.q || "").trim().slice(0, 100);
    if (!term) return res.json({ messages: [] });
    const rooms = await Room.find({ members: req.user._id, bannedMembers: { $ne: req.user._id }, requestStatus: { $nin: ["pending", "declined", "cancelled"] } }).select("roomName").lean();
    const cleared = new Map((req.user.clearedRooms || []).map((item) => [item.room, item.clearedAt]));
    const uncleared = [];
    const accessible = [];
    for (const { roomName } of rooms) {
      const cutoff = cleared.get(roomName);
      if (cutoff) accessible.push({ room: roomName, timestamp: { $gt: cutoff } });
      else uncleared.push(roomName);
    }
    if (uncleared.length === 1) accessible.push({ room: uncleared[0] });
    else if (uncleared.length) accessible.push({ room: { $in: uncleared } });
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

const historyProjection = "room user userId clientMessageId mediaGroupId text system systemAction systemTargets voice attachment replyTo reactions timestamp edited forwarded originUserId deleted deletedByUserId deletedByUsername deletedByAdmin deliveredTo readBy __v";
exports.historyProjection = historyProjection;

exports.presentMessage = (message, user, hidden) => {
  if (hidden.has(String(message._id))) return { _id: message._id, room: message.room, user: message.user, userId: message.userId, timestamp: message.timestamp, deleted: true, deletedByUserId: user._id, deletedByUsername: user.username };
  return message.replyTo?.id && hidden.has(String(message.replyTo.id)) ? { ...message, replyTo: { ...message.replyTo, user: "", text: "Message deleted" } } : message;
};

const historyCursor = (room, message) =>
  Buffer.from(JSON.stringify([room, message.timestamp ?? null, String(message._id)])).toString("base64url");

const validHistoryLimit = (limit) => typeof limit === "string" && /^([1-9]|[1-4][0-9]|50)$/.test(limit);

function parseHistoryCursor(room, value) {
  if (typeof value !== "string" || value.length > 4096 || !/^[\w-]+$/.test(value)) return null;
  try {
    const [name, timestamp, id, extra] = JSON.parse(Buffer.from(value, "base64url"));
    if (name !== room || extra !== undefined || typeof id !== "string" || !/^[a-f0-9]{24}$/i.test(id)) return null;
    if (timestamp === null) return { timestamp: null, _id: new mongoose.Types.ObjectId(id) };
    if (typeof timestamp !== "string" || !Number.isFinite(Date.parse(timestamp))) return null;
    return { timestamp: new Date(timestamp), _id: new mongoose.Types.ObjectId(id) };
  } catch { return null; }
}

function historyBoundary({ timestamp, _id }, direction, inclusive = false) {
  const comparison = direction === -1 ? "$lt" : "$gt";
  const idComparison = inclusive ? `${comparison}e` : comparison;
  const clauses = [{ timestamp: timestamp ?? null, _id: { [idComparison]: _id } }];
  if (timestamp) {
    clauses.push({ timestamp: { [comparison]: timestamp } });
    if (direction === -1) clauses.push({ timestamp: null });
  } else if (direction === 1) clauses.push({ timestamp: { $type: "date" } });
  return { $or: clauses };
}

exports.getMessages = async (req, res) => {
  const room = req.params.room;
  const read = (query) => req.sync ? query.readConcern("majority") : query;
  try {
    const { limit, before, after, around, shared, q } = req.query || {};
    const paged = [limit, before, after, around].some((value) => value !== undefined);
    if ((limit !== undefined && !validHistoryLimit(limit)) ||
        [before, after, around].filter((value) => value !== undefined).length > 1 ||
        (around !== undefined && (typeof around !== "string" || !/^[a-f0-9]{24}$/i.test(around))) ||
        (shared !== undefined && (shared !== "1" || around || q !== undefined)) ||
        (q !== undefined && (!paged || typeof q !== "string" || !q.trim() || q.length > 2000 || after || around))) {
      return res.status(400).json({ error: "Invalid history parameters." });
    }
    const boundary = before ?? after;
    const scope = JSON.stringify([room, shared ? "shared" : q === undefined ? "history" : createHash("sha256").update(q.trim()).digest("hex")]);
    const cursor = boundary === undefined ? null : parseHistoryCursor(scope, boundary);
    if (boundary !== undefined && !cursor) return res.status(400).json({ error: "Invalid history cursor." });
    const roomInfo = await read(Room.findOne({ roomName: room }))
      .select("members bannedMembers isDirect requestStatus").lean();
    if (!canReadRoom(roomInfo, req.user._id)) return res.status(403).json({ error: "Chat unavailable." });
    const clearedAt = (req.user.clearedRooms || []).find((entry) => entry.room === room)?.clearedAt;
    const query = { room };
    if (clearedAt) query.timestamp = { $gt: clearedAt };
    const hidden = new Set((req.user.hiddenMessages || []).map(String));
    if (q !== undefined) {
      query._id = { $nin: [...hidden] };
      query.deleted = { $ne: true };
      query.system = { $ne: true };
      query.$expr = { $regexMatch: {
        input: { $concat: [
          { $ifNull: ["$user", ""] }, " ", { $ifNull: ["$text", ""] }, " ",
          { $cond: [{ $in: ["$replyTo.id", req.user.hiddenMessages || []] }, "Message deleted", { $ifNull: ["$replyTo.text", ""] }] },
        ] },
        regex: q.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
        options: "i",
      } };
    }
    const present = (message) => exports.presentMessage(message, req.user, hidden);
    if (shared) {
      Object.assign(query, { deleted: { $ne: true }, _id: { $nin: [...hidden] }, $or: [
        { "attachment.id": { $ne: null } }, { "voice.id": { $ne: null } }, { text: /https?:\/\//i },
      ] });
    }
    if (!paged) {
      const rows = Message.find(query).sort({ timestamp: 1, _id: 1 });
      if (shared) rows.select("room user userId text attachment voice timestamp");
      const messages = await rows.lean();
      return res.json(messages.map(present));
    }

    const pageSize = Number(limit ?? 40);
    const anchor = around && await Message.findOne({ ...query, _id: around }).select("timestamp").lean();
    if (around && !anchor) return res.status(404).json({ error: "Message unavailable." });
    const direction = after ? 1 : -1;
    const edge = anchor || cursor;
    const filter = edge ? { $and: [query, historyBoundary(edge, direction, Boolean(anchor))] } : query;
    const rows = await read(Message.find(filter)).select(historyProjection)
      .sort({ timestamp: direction, _id: direction }).limit(pageSize + 1).lean();
    const more = rows.length > pageSize;
    const page = rows.slice(0, pageSize);
    if (direction === -1) page.reverse();
    const first = page[0];
    const last = page.at(-1);
    return res.json({
      messages: page.map(present),
      nextCursor: first && (after || more) ? historyCursor(scope, first) : null,
      newerCursor: last && (around || before || (more && after)) ? historyCursor(scope, last) : null,
    });
  } catch (error) {
    logError("Fetching messages failed", error);
    res.status(500).json({ error: "Error fetching messages" });
  }
};

const visibleMediaMessage = async (user, room, field, id) => {
  const clearedAt = (user.clearedRooms || []).find((entry) => entry.room === room)?.clearedAt;
  return Message.exists({ room, [field]: id, deleted: { $ne: true }, _id: { $nin: user.hiddenMessages || [] }, ...(clearedAt && { timestamp: { $gt: clearedAt } }) });
};

exports.getVoice = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ error: "Voice message not found." });
    const voice = await Voice.findById(req.params.id).select("room mimeType").lean();
    if (!voice) return res.status(404).json({ error: "Voice message not found." });
    const room = await Room.findOne({ roomName: voice.room }).select("members bannedMembers isDirect requestStatus").lean();
    if (!canReadRoom(room, req.user._id)) {
      return res.status(403).json({ error: "Chat unavailable." });
    }
    if (!(await visibleMediaMessage(req.user, voice.room, "voice.id", voice._id))) return res.status(404).json({ error: "Voice message not found." });
    const bytes = await Voice.findById(voice._id).select("data");
    if (!bytes) return res.status(404).json({ error: "Voice message not found." });
    res.set({ "Content-Type": voice.mimeType, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" });
    res.send(bytes.data);
  } catch (error) {
    logError("Fetching voice failed", error);
    res.status(500).json({ error: "Error fetching voice message" });
  }
};

exports.getAttachment = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ error: "File not found." });
    const attachment = await Attachment.findById(req.params.id).select("room mimeType name size").lean();
    if (!attachment) return res.status(404).json({ error: "File not found." });
    const room = await Room.findOne({ roomName: attachment.room }).select("members bannedMembers isDirect requestStatus").lean();
    if (!canReadRoom(room, req.user._id)) return res.status(403).json({ error: "Chat unavailable." });
    if (!(await visibleMediaMessage(req.user, attachment.room, "attachment.id", attachment._id))) return res.status(404).json({ error: "File not found." });
    const loadBytes = async () => (await Attachment.findById(attachment._id).select("data"))?.data;
    res.set({ "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" });
    if (req.query.preview === "1" && ["image/jpeg", "image/png", "image/webp"].includes(attachment.mimeType)) {
      const preview = await thumbnail(String(attachment._id), loadBytes);
      return res.type("image/webp").send(preview);
    }
    const bytes = await loadBytes();
    if (!bytes) return res.status(404).json({ error: "File not found." });
    res.set({ "Content-Type": attachment.mimeType, "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(attachment.name).replace(/['()*]/g, (char) => "%" + char.charCodeAt(0).toString(16))}` });
    if (attachment.mimeType.startsWith("video/")) {
      res.set("Accept-Ranges", "bytes");
      if (req.get("range")) {
        const ranges = req.range(bytes.length);
        if (!ranges || ranges.length !== 1 || ranges.type !== "bytes") return res.status(416).set("Content-Range", `bytes */${bytes.length}`).end();
        const { start, end } = ranges[0];
        return res.status(206).set("Content-Range", `bytes ${start}-${end}/${bytes.length}`).send(bytes.subarray(start, end + 1));
      }
    }
    res.send(bytes);
  } catch (error) {
    if (!error.status || error.status >= 500) logError("Fetching attachment failed", error);
    res.status(error.status || 500).json({ error: "Error fetching file" });
  }
};
