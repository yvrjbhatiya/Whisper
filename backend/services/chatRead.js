const mongoose = require("mongoose");
const Message = require("../models/Message");
const Room = require("../models/Room");
const { userRoom } = require("../config/socketRooms");
const { commandError } = require("./messageCommandInput");
const { canReadRoom } = require("./roomPermissions");

async function markChatRead(user, roomName, messageId, io) {
  const room = await Room.findOne({ roomName });
  if (!canReadRoom(room, user._id)) {
    throw commandError(403, "Chat unavailable.");
  }
  const uid = String(user._id);
  const share = !room.isDirect || user.privacySettings?.readReceipts !== false;
  const cutoff = (user.clearedRooms || []).find((entry) => entry.room === roomName)?.clearedAt;
  const visible = {
    room: roomName, _id: { $nin: user.hiddenMessages || [] }, deleted: { $ne: true },
    ...(cutoff && { timestamp: { $gt: cutoff } }),
  };
  let through;
  const boundary = {};
  if (messageId != null) {
    if (typeof messageId !== "string" || !/^[\da-f]{24}$/i.test(messageId)) throw commandError(400, "Choose a valid message.");
    const latest = await Message.findOne({ ...visible, _id: { ...visible._id, $eq: new mongoose.Types.ObjectId(messageId) } })
      .select("_id timestamp").lean();
    if (!latest) throw commandError(404, "Message unavailable.");
    boundary.$or = latest.timestamp
      ? [{ timestamp: { $lt: latest.timestamp } }, { timestamp: latest.timestamp, _id: { $lte: latest._id } }, { timestamp: null }]
      : [{ timestamp: null, _id: { $lte: latest._id } }];
    through = { id: String(latest._id), timestamp: latest.timestamp ? new Date(latest.timestamp).getTime() : 0 };
  }
  const unreadFilter = { ...visible, ...boundary, userId: { $ne: user._id }, readBy: { $ne: user._id }, privatelyReadBy: { $ne: user._id } };
  const unread = await Message.find(unreadFilter).select("_id userId").lean();
  let read = 0;
  if (unread.length) {
    const result = await Message.updateMany({
      ...unreadFilter, _id: { ...visible._id, $in: unread.map((message) => message._id) },
    },
      { $addToSet: { [share ? "readBy" : "privatelyReadBy"]: user._id, deliveredTo: user._id } });
    read = result.modifiedCount;
  }
  if (read) {
    for (const message of unread) {
      if (share && message.userId) io?.to(userRoom(message.userId)).emit("messageRead", { messageId: String(message._id), readerId: uid, room: roomName });
    }
    io?.to(userRoom(uid)).emit("roomRead", { room: roomName, refresh: true, through });
  }
  return { read, through };
}

module.exports = { markChatRead };
