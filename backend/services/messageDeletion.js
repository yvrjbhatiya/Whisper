const mongoose = require("mongoose");
const Message = require("../models/Message");
const Room = require("../models/Room");
const Voice = require("../models/Voice");
const Attachment = require("../models/Attachment");

async function deleteForEveryone(messageId, userId) {
  const session = await mongoose.startSession();
  let message, room;
  try {
    await session.withTransaction(async () => {
      message = await Message.findById(messageId).session(session);
      if (!message || message.deleted || message.system || !message.userId || String(message.userId) !== String(userId)) { const error = new Error("You can only delete your own messages for everyone."); error.expected = true; throw error; }
      room = await Room.findOne({ roomName: message.room }).session(session);
      if (!room || !room.members.some((id) => String(id) === String(userId)) || (room.bannedMembers || []).some((id) => String(id) === String(userId)) || (room.isDirect && room.requestStatus && room.requestStatus !== "accepted")) { const error = new Error("This chat is unavailable."); error.expected = true; throw error; }
      if (message.voice?.id) { await Voice.deleteOne({ _id: message.voice.id }, { session }); message.voice = undefined; }
      if (message.attachment?.id) { await Attachment.deleteOne({ _id: message.attachment.id }, { session }); message.attachment = undefined; }
      await Message.updateMany({ room: message.room, "replyTo.id": message._id }, { $set: { "replyTo.user": "", "replyTo.text": "Message deleted" } }, { session });
      message.text = "Message deleted";
      message.deleted = true;
      await message.save({ session });
    });
    return { message, room };
  } finally { await session.endSession(); }
}

module.exports = { deleteForEveryone };
