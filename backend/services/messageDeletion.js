const mongoose = require("mongoose");
const Message = require("../models/Message");
const Room = require("../models/Room");
const Voice = require("../models/Voice");
const Attachment = require("../models/Attachment");

async function deleteForEveryone(messageId, userId, username, { transaction, expectedRoom } = {}) {
  if (transaction) return deleteInTransaction(messageId, userId, username, transaction, expectedRoom);
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => { result = await deleteInTransaction(messageId, userId, username, session); });
    return result;
  } finally { await session.endSession(); }
}

async function deleteInTransaction(messageId, userId, username, session, expectedRoom) {
  const message = await Message.findById(messageId).session(session);
  if (!message || message.deleted || message.system || !message.userId) { const error = new Error("That message can't be deleted."); error.expected = true; throw error; }
  if (expectedRoom && message.room !== expectedRoom) { const error = new Error("This chat is unavailable."); error.expected = true; throw error; }
  const room = await Room.findOne({ roomName: message.room }).session(session);
  if (!room || !room.members.some((id) => String(id) === String(userId)) || (room.bannedMembers || []).some((id) => String(id) === String(userId)) || (room.isDirect && room.requestStatus && room.requestStatus !== "accepted")) { const error = new Error("This chat is unavailable."); error.expected = true; throw error; }
  const isAuthor = String(message.userId) === String(userId);
  const isGroupAdmin = !room.isDirect && (room.admins || []).some((id) => String(id) === String(userId));
  if (!isAuthor && !isGroupAdmin) { const error = new Error("You can only delete your own messages for everyone."); error.expected = true; throw error; }
  if (message.voice?.id) { await Voice.deleteOne({ _id: message.voice.id }, { session }); message.voice = undefined; }
  if (message.attachment?.id) { await Attachment.deleteOne({ _id: message.attachment.id }, { session }); message.attachment = undefined; }
  await Message.updateMany({ room: message.room, "replyTo.id": message._id }, { $set: { "replyTo.user": "", "replyTo.text": "Message deleted" }, $inc: { __v: 1 } }, { session });
  message.text = "Message deleted";
  message.deleted = true;
  message.deletedByUserId = userId;
  message.deletedByUsername = String(username || "").slice(0, 24);
  message.deletedByAdmin = isGroupAdmin;
  message.increment();
  await message.save({ session });
  return { message, room };
}

module.exports = { deleteForEveryone };
