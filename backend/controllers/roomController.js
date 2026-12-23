const Room = require("../models/Room");
const Message = require("../models/Message");
const Voice = require("../models/Voice");
const Attachment = require("../models/Attachment");
const User = require("../models/User");
const bcrypt = require("bcrypt");
const crypto = require("crypto");
const mongoose = require("mongoose");
const activityGate = require("../config/activityGate");

const newInviteId = () => crypto.randomBytes(4).toString("hex").toUpperCase();
const evictMember = async (req, roomName, memberId) => {
  const io = req.app.get("io");
  if (!io) return;
  const sockets = await io.in(roomName).fetchSockets();
  sockets.filter((socket) => String(socket.data.user?._id) === String(memberId)).forEach((socket) => socket.leave(roomName));
};

exports.createRoom = async (req, res) => {
  try {
    const roomName = req.body.roomName?.trim();
    const isPrivate = Boolean(req.body.isPrivate);
    if (!roomName || roomName.length > 30) return res.status(400).json({ error: "Enter a room name up to 30 characters." });
    if (await Room.exists({ roomName })) return res.status(409).json({ error: "That room name is already in use." });
    if (isPrivate && (!req.body.password || req.body.password.length < 6)) return res.status(400).json({ error: "Private-room password must be at least 6 characters." });
    let inviteId;
    if (isPrivate) do { inviteId = newInviteId(); } while (await Room.exists({ inviteId }));
    const description = (req.body.description || "").trim();
    if (description.length > 280) return res.status(400).json({ error: "About must be 280 characters or less." });
    await Room.create({ roomName, isPrivate, owner: req.user._id, inviteId, password: isPrivate ? await bcrypt.hash(req.body.password, 12) : undefined, description, members: [req.user._id], admins: [req.user._id] });
    res.json({ success: true, inviteId });
  } catch { res.status(500).json({ error: "Failed to create room." }); }
};

exports.listRooms = async (req, res) => {
  const rooms = await Room.find({ $or: [{ isPrivate: false }, { members: req.user._id }] }).populate("members", "username displayName avatar lastSeen privacySettings isDeleted").sort({ roomName: 1 });
  const roomNames = rooms.map((room) => room.roomName);
  const directRoomNames = rooms.filter((room) => room.isDirect).map((room) => room.roomName);
  // Previews are an enhancement, never a reason to fail the whole inbox.
  // This also lets old Mongo deployments keep working while indexes are built.
  let latestMessages = [];
  let unreadCounts = [];
  try {
    [latestMessages, unreadCounts] = await Promise.all([
      Message.aggregate([
        { $match: { room: { $in: roomNames }, deleted: { $ne: true } } },
        { $sort: { timestamp: -1 } },
        { $group: { _id: "$room", message: { $first: "$$ROOT" } } },
      ]),
      Message.aggregate([
        { $match: { room: { $in: directRoomNames }, userId: { $ne: req.user._id }, readBy: { $ne: req.user._id }, deleted: false } },
        { $group: { _id: "$room", count: { $sum: 1 } } },
      ]),
    ]);
  } catch (error) {
    console.error("Room preview query failed; returning room list without previews:", error);
  }
  const previews = new Map(latestMessages.filter(({ message }) => message).map(({ _id, message }) => [_id, {
    text: message.text || "", voice: Boolean(message.voice), attachment: message.attachment ? { name: message.attachment.name, image: String(message.attachment.mimeType || "").startsWith("image/") } : null, sender: message.user || "",
    senderId: message.userId, timestamp: message.timestamp,
  }]));
  const unreadByRoom = new Map(unreadCounts.map(({ _id, count }) => [_id, count]));
  const clearedAtByRoom = new Map((req.user.clearedRooms || []).map(({ room, clearedAt }) => [room, clearedAt]));
  res.json(rooms.map((room) => {
    const peer = room.isDirect && room.members.find((member) => String(member._id) !== String(req.user._id));
    const preview = previews.get(room.roomName);
    const clearedAt = clearedAtByRoom.get(room.roomName);
    const visiblePreview = preview && (!clearedAt || new Date(preview.timestamp) > new Date(clearedAt)) ? preview : null;
    return { name: room.roomName, displayName: peer ? (peer.displayName || peer.username) : room.roomName, peerId: peer?._id, peerUsername: peer?.isDeleted ? "" : peer?.username, peerAvatar: peer?.privacySettings?.avatar === "nobody" ? "" : peer?.avatar || "", peerLastSeen: peer?.lastSeen, isPrivate: room.isPrivate, isDirect: room.isDirect, historyCleared: Boolean(room.isDirect && clearedAt && !visiblePreview), unreadCount: unreadByRoom.get(room.roomName) || 0, preview: visiblePreview, inviteId: room.isPrivate ? room.inviteId : undefined, description: room.description || "", memberCount: room.members.length, isOwner: String(room.owner) === String(req.user._id), isAdmin: (room.admins || []).some((id) => String(id) === String(req.user._id)) };
  }));
};

exports.clearHistory = async (req, res) => {
  const room = await Room.findOne({ roomName: req.params.roomName });
  if (!room || !room.members.some((id) => String(id) === String(req.user._id))) {
    return res.status(403).json({ error: "Room unavailable." });
  }
  const clearedAt = new Date();
  req.user.clearedRooms = (req.user.clearedRooms || []).filter((entry) => entry.room !== room.roomName);
  req.user.clearedRooms.push({ room: room.roomName, clearedAt });
  await Promise.all([
    req.user.save(),
    Message.updateMany(
      { room: room.roomName, userId: { $ne: req.user._id }, readBy: { $ne: req.user._id } },
      { $addToSet: { readBy: req.user._id, deliveredTo: req.user._id } },
    ),
  ]);
  res.json({ success: true, clearedAt });
};

// Removing shared history also removes its binary media. The process-local
// gate prevents in-flight sends from recreating items during the transaction.
exports.deleteHistoryForEveryone = async (req, res) => {
  if (process.env.ACCOUNT_DELETION_SINGLE_INSTANCE !== "true") return res.status(503).json({ error: "Shared history deletion is not enabled on this server. Contact the Whisper administrator." });
  return activityGate.runExclusive(async () => {
    const session = await mongoose.startSession();
    let members;
    try {
      await session.withTransaction(async () => {
        const room = await Room.findOne({ roomName: req.params.roomName }).session(session);
        const id = String(req.user._id);
        if (!(await User.exists({ _id: req.user._id, isDeleted: { $ne: true } }).session(session)) || !room || !room.members.some((member) => String(member) === id) || (room.bannedMembers || []).some((member) => String(member) === id)) {
          const error = new Error("Room unavailable."); error.status = 403; throw error;
        }
        if (!room.isDirect && String(room.owner) !== id && !(room.admins || []).some((admin) => String(admin) === id)) {
          const error = new Error("Only room owners and admins can delete history for everyone."); error.status = 403; throw error;
        }
        await Message.deleteMany({ room: room.roomName }, { session });
        await Voice.deleteMany({ room: room.roomName }, { session });
        await Attachment.deleteMany({ room: room.roomName }, { session });
        members = room.members.map(String);
      });
      const io = req.app.get("io");
      if (io) io.to([req.params.roomName, ...members.map((id) => `user:${id}`)]).emit("historyDeleted", { room: req.params.roomName });
      return res.json({ success: true });
    } catch (error) {
      console.error("Shared history deletion failed:", error.message);
      return res.status(error.status || 503).json({ error: error.status ? error.message : "Couldn't delete history. Please try again." });
    } finally { await session.endSession(); }
  });
};

exports.createDirectRoom = async (req, res) => {
  const username = req.body.username?.trim().toLowerCase();
  const peer = await User.findOne({ username, isDeleted: { $ne: true } });
  if (!peer) return res.status(404).json({ error: "No user has that username." });
  if (String(peer._id) === String(req.user._id)) return res.status(400).json({ error: "Choose another person to start a direct message." });
  if ((peer.blockedUsers || []).some((id) => String(id) === String(req.user._id)) || (req.user.blockedUsers || []).some((id) => String(id) === String(peer._id))) return res.status(403).json({ error: "This conversation is unavailable." });
  const ids = [String(req.user._id), String(peer._id)].sort();
  const directKey = ids.join(":");
  let room = await Room.findOne({ directKey });
  if (!room) room = await Room.create({ roomName: `dm-${crypto.randomBytes(12).toString("hex")}`, isPrivate: true, isDirect: true, directKey, members: [req.user._id, peer._id] });
  res.json({ success: true, room: { name: room.roomName, displayName: peer.username, isPrivate: true, isDirect: true } });
};

exports.joinPrivateRoom = async (req, res) => {
  const inviteId = req.body.inviteId?.trim().toUpperCase();
  const { password } = req.body;
  const room = await Room.findOne({ inviteId }).select("+password");
  if (!room || !room.isPrivate || !(await bcrypt.compare(password || "", room.password || ""))) return res.status(401).json({ error: "That room ID or password is incorrect." });
  if (!room.members.some((id) => String(id) === String(req.user._id))) {
    room.members.push(req.user._id);
    await room.save();
  }
  res.json({ success: true, room: { name: room.roomName, isPrivate: true, inviteId: room.inviteId } });
};

exports.joinPublicRoom = async (req, res) => {
  const room = await Room.findOne({ roomName: req.params.roomName });
  if (!room || room.isPrivate || room.isDirect) return res.status(404).json({ error: "Public room not found." });
  if ((room.bannedMembers || []).some((id) => String(id) === String(req.user._id))) return res.status(403).json({ error: "You have been banned from this room." });
  if (!room.members.some((id) => String(id) === String(req.user._id))) {
    room.members.push(req.user._id);
    await room.save();
  }
  res.json({ success: true, room: { name: room.roomName, isPrivate: false } });
};

exports.deleteRoom = async (req, res) => {
  const room = await Room.findOne({ roomName: req.params.roomName });
  if (!room) return res.status(404).json({ error: "Room not found." });
  if (!room.isPrivate || room.isDirect || String(room.owner) !== String(req.user._id)) return res.status(403).json({ error: "Only the private-room creator can delete it." });
  await Message.deleteMany({ room: room.roomName });
  await Voice.deleteMany({ room: room.roomName });
  await Attachment.deleteMany({ room: room.roomName });
  await room.deleteOne();
  res.json({ success: true });
};

const roomForMember = async (req, res) => {
  const room = await Room.findOne({ roomName: req.params.roomName });
  if (!room) { res.status(404).json({ error: "Room not found." }); return null; }
  if (room.isDirect || !room.members.some((id) => String(id) === String(req.user._id))) {
    res.status(403).json({ error: "You don't have access to this room." }); return null;
  }
  return room;
};

exports.getRoomDetails = async (req, res) => {
  const room = await roomForMember(req, res);
  if (!room) return;
  await room.populate("members", "username displayName avatar privacySettings");
  const admins = new Set((room.admins || [room.owner]).map((id) => String(id)));
  res.json({ room: {
    name: room.roomName, description: room.description || "", isPrivate: room.isPrivate, inviteId: room.inviteId,
    ownerId: String(room.owner), isOwner: String(room.owner) === String(req.user._id),
    isAdmin: admins.has(String(req.user._id)),
    members: room.members.map((member) => ({ id: String(member._id), username: member.username, displayName: member.displayName || member.username, avatar: String(member._id) !== String(req.user._id) && member.privacySettings?.avatar === "nobody" ? "" : member.avatar || "", isAdmin: admins.has(String(member._id)) })),
  } });
};

exports.addMember = async (req, res) => {
  const room = await roomForMember(req, res);
  if (!room) return;
  if (!(room.admins || [room.owner]).some((id) => String(id) === String(req.user._id))) return res.status(403).json({ error: "Only room admins can add members." });
  const username = req.body.username?.trim().toLowerCase();
  const member = await User.findOne({ username });
  if (!member) return res.status(404).json({ error: "No user has that username." });
  if (!room.members.some((id) => String(id) === String(member._id))) { room.members.push(member._id); await room.save(); }
  res.json({ success: true });
};

exports.removeMember = async (req, res) => {
  const room = await roomForMember(req, res);
  if (!room) return;
  if (!(room.admins || [room.owner]).some((id) => String(id) === String(req.user._id))) return res.status(403).json({ error: "Only room admins can remove members." });
  const memberId = req.params.memberId;
  if (String(room.owner) === memberId) return res.status(400).json({ error: "The room owner cannot be removed." });
  room.members = room.members.filter((id) => String(id) !== memberId);
  room.admins = (room.admins || [room.owner]).filter((id) => String(id) !== memberId);
  await room.save();
  await evictMember(req, room.roomName, memberId);
  res.json({ success: true });
};

exports.setAdmin = async (req, res) => {
  const room = await roomForMember(req, res);
  if (!room) return;
  if (String(room.owner) !== String(req.user._id)) return res.status(403).json({ error: "Only the room owner can choose admins." });
  const memberId = req.params.memberId;
  if (!room.members.some((id) => String(id) === memberId)) return res.status(404).json({ error: "That user is not in this room." });
  const shouldBeAdmin = Boolean(req.body.isAdmin);
  if (memberId === String(room.owner) && !shouldBeAdmin) return res.status(400).json({ error: "The room owner must remain an admin." });
  if (!room.admins?.length) room.admins = [room.owner];
  const isAdmin = room.admins.some((id) => String(id) === memberId);
  if (shouldBeAdmin && !isAdmin) room.admins.push(memberId);
  if (!shouldBeAdmin && isAdmin) room.admins = room.admins.filter((id) => String(id) !== memberId);
  await room.save();
  res.json({ success: true });
};

exports.banMember = async (req, res) => {
  const room = await roomForMember(req, res);
  if (!room) return;
  if (!(room.admins || [room.owner]).some((id) => String(id) === String(req.user._id))) return res.status(403).json({ error: "Only room admins can ban members." });
  if (room.isPrivate || room.isDirect) return res.status(400).json({ error: "Banning is available for public rooms only." });
  const memberId = req.params.memberId;
  if (String(room.owner) === memberId) return res.status(400).json({ error: "The room owner cannot be banned." });
  if (!room.members.some((id) => String(id) === memberId)) return res.status(404).json({ error: "That user is not in this room." });
  room.members = room.members.filter((id) => String(id) !== memberId);
  room.admins = (room.admins || [room.owner]).filter((id) => String(id) !== memberId);
  if (!(room.bannedMembers || []).some((id) => String(id) === memberId)) room.bannedMembers.push(memberId);
  await room.save();
  await evictMember(req, room.roomName, memberId);
  res.json({ success: true });
};
