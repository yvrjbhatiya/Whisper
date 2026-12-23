const Message = require("../models/Message");
const Room = require("../models/Room");
const Voice = require("../models/Voice");
const Attachment = require("../models/Attachment");

exports.searchMessages = async (req, res) => {
  try {
    const term = String(req.query.q || "").trim().slice(0, 100);
    if (!term) return res.json({ messages: [] });
    const rooms = await Room.find({ members: req.user._id, bannedMembers: { $ne: req.user._id }, requestStatus: { $nin: ["pending", "declined", "cancelled"] } }).select("roomName").lean();
    const cleared = new Map((req.user.clearedRooms || []).map((item) => [item.room, item.clearedAt]));
    const accessible = rooms.map(({ roomName }) => ({ room: roomName, ...(cleared.has(roomName) ? { timestamp: { $gt: cleared.get(roomName) } } : {}) }));
    if (!accessible.length) return res.json({ messages: [] });
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const messages = await Message.find({ $or: accessible, deleted: { $ne: true }, text: { $regex: escaped, $options: "i" } }).select("room user text timestamp").sort({ timestamp: -1 }).limit(50).lean();
    res.json({ messages });
  } catch { res.status(500).json({ error: "Couldn't search messages." }); }
};

// Logic to get messages by room
exports.getMessages = async (req, res, next) => {
  const room = req.params.room;
  try {
    const roomInfo = await Room.findOne({ roomName: room });
    if (!roomInfo || !roomInfo.members.some((id) => String(id) === String(req.user._id)) || (roomInfo.bannedMembers || []).some((id) => String(id) === String(req.user._id)) || (roomInfo.isDirect && roomInfo.requestStatus && roomInfo.requestStatus !== "accepted")) return res.status(403).json({ error: "Room unavailable." });
    // `lean` skips Mongoose document hydration; chats only need plain JSON and
    // this noticeably shortens room-open time on mobile.
    const clearedAt = (req.user.clearedRooms || []).find((entry) => entry.room === room)?.clearedAt;
    const query = { room };
    if (clearedAt) query.timestamp = { $gt: clearedAt };
    const messages = await Message.find(query).sort({ timestamp: 1 }).lean();
    res.json(messages);
  } catch (error) {
    console.error("Error fetching messages:", error);
    res.status(500).json({ error: "Error fetching messages" });
  }
};

// Streams one voice message's audio, only to people who can access its room.
exports.getVoice = async (req, res) => {
  try {
    const voice = await Voice.findById(req.params.id);
    if (!voice) return res.status(404).json({ error: "Voice message not found." });
    const room = await Room.findOne({ roomName: voice.room });
    if (!room || !room.members.some((id) => String(id) === String(req.user._id)) || (room.bannedMembers || []).some((id) => String(id) === String(req.user._id)) || (room.isDirect && room.requestStatus && room.requestStatus !== "accepted")) {
      return res.status(403).json({ error: "Room unavailable." });
    }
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
    if (!room || !room.members.some((id) => String(id) === String(req.user._id)) || (room.bannedMembers || []).some((id) => String(id) === String(req.user._id)) || (room.isDirect && room.requestStatus && room.requestStatus !== "accepted")) return res.status(403).json({ error: "Room unavailable." });
    const safeName = attachment.name.replace(/[\\"\r\n]/g, "_");
    res.set({ "Content-Type": attachment.mimeType, "Content-Length": attachment.size, "Content-Disposition": `inline; filename="${safeName}"`, "Cache-Control": "private, max-age=86400", "X-Content-Type-Options": "nosniff" });
    res.send(attachment.data);
  } catch (error) {
    console.error("Error fetching attachment:", error);
    res.status(500).json({ error: "Error fetching file" });
  }
};
