const mongoose = require("mongoose");

// Binary files are stored separately so normal chat history remains small.
const attachmentSchema = new mongoose.Schema({
  room: { type: String, index: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  data: { type: Buffer, required: true },
  name: { type: String, required: true, maxlength: 120 },
  mimeType: { type: String, required: true, maxlength: 100 },
  size: { type: Number, required: true },
  createdAt: { type: Date, default: Date.now },
});

module.exports = mongoose.model("Attachment", attachmentSchema);
