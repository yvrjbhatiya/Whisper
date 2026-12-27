const mongoose = require("mongoose");

const voiceSchema = new mongoose.Schema({
  room: { type: String, index: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  data: { type: Buffer, required: true },
  mimeType: { type: String, default: "audio/webm" },
  size: Number,
  createdAt: { type: Date, default: Date.now },
});

module.exports = mongoose.model("Voice", voiceSchema);
