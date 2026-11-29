const mongoose = require("mongoose");

// Audio is kept apart from messages so loading a chat's history stays light.
const voiceSchema = new mongoose.Schema({
  room: { type: String, index: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  data: { type: Buffer, required: true },
  mimeType: { type: String, default: "audio/webm" },
  size: Number,
  createdAt: { type: Date, default: Date.now },
});

module.exports = mongoose.model("Voice", voiceSchema);
