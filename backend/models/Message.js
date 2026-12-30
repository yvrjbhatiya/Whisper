const mongoose = require("mongoose");

const messageSchema = new mongoose.Schema({
    user: String,
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    clientMessageId: { type: String, maxlength: 80 },
    mediaGroupId: { type: String, maxlength: 80, index: true },
    text: { type: String, default: "" },
    system: { type: Boolean, default: false },
    systemAction: { type: String, enum: ["admin_granted", "admin_revoked"] },
    systemTargets: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
    voice: {
      id: { type: mongoose.Schema.Types.ObjectId, ref: "Voice" },
      duration: Number,
      mimeType: String,
    },
    attachment: {
      id: { type: mongoose.Schema.Types.ObjectId, ref: "Attachment" },
      name: { type: String, maxlength: 120 },
      mimeType: { type: String, maxlength: 100 },
      size: Number,
    },
    replyTo: {
      id: { type: mongoose.Schema.Types.ObjectId, ref: "Message" },
      user: String,
      text: { type: String, maxlength: 220 },
    },
    reactions: [{
      emoji: { type: String, maxlength: 64 },
      userIds: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
    }],
    timestamp: { type: Date, default: Date.now },
    room: String,
    edited: { type: Boolean, default: false },
    forwarded: { type: Boolean, default: false },
    originUserId: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    deleted: { type: Boolean, default: false },
    deletedByUserId: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    deletedByUsername: { type: String, maxlength: 24 },
    deletedByAdmin: { type: Boolean, default: false },
    deliveredTo: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
    privatelyReadBy: { type: [mongoose.Schema.Types.ObjectId], select: false, default: undefined },
    readBy: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
  });

messageSchema.index({ room: 1, timestamp: -1 });
messageSchema.index({ room: 1, timestamp: -1, _id: -1 });
messageSchema.index({ "attachment.id": 1, room: 1 }, { partialFilterExpression: { "attachment.id": { $exists: true } } });
messageSchema.index({ "voice.id": 1, room: 1 }, { partialFilterExpression: { "voice.id": { $exists: true } } });
messageSchema.index({ userId: 1, clientMessageId: 1 }, { unique: true, partialFilterExpression: { clientMessageId: { $type: "string" } } });
messageSchema.index({ room: 1, userId: 1, readBy: 1, deleted: 1 });

const Message = mongoose.model("Message", messageSchema);

module.exports = Message;
