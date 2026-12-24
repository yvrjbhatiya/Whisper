const mongoose = require("mongoose");

const messageSchema = new mongoose.Schema({
    user: String,
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    clientMessageId: { type: String, maxlength: 80 },
    text: { type: String, default: "" },
    system: { type: Boolean, default: false },
    systemAction: { type: String, enum: ["admin_granted", "admin_revoked"] },
    systemTargets: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
    // Set for voice messages; the audio itself lives in the Voice collection.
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
    // Keep a small immutable preview so replies remain useful if the original
    // message is edited or deleted later.
    replyTo: {
      id: { type: mongoose.Schema.Types.ObjectId, ref: "Message" },
      user: String,
      text: { type: String, maxlength: 220 },
    },
    reactions: [{
      emoji: { type: String, maxlength: 64 },
      userIds: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
    }],
    timestamp: { type: Date, default: Date.now }, // Add default value for timestamp
    room: String,
    edited: { type: Boolean, default: false },
    forwarded: { type: Boolean, default: false },
    originUserId: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    deleted: { type: Boolean, default: false },
    // These arrays make delivery state durable, so it survives refreshes/reconnects.
    deliveredTo: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
    readBy: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
  });

messageSchema.index({ room: 1, timestamp: -1 });
messageSchema.index({ userId: 1, clientMessageId: 1 }, { unique: true, partialFilterExpression: { clientMessageId: { $type: "string" } } });
messageSchema.index({ room: 1, userId: 1, readBy: 1, deleted: 1 });

const Message = mongoose.model("Message", messageSchema);

module.exports = Message;


// Create a message schema
