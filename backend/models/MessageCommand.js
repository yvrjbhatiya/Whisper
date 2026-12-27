const mongoose = require("mongoose");

const schema = new mongoose.Schema({
  _id: String,
  userId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
  fingerprint: { type: String, required: true },
  messageId: mongoose.Schema.Types.ObjectId,
}, { timestamps: true });

module.exports = mongoose.model("MessageCommand", schema);
