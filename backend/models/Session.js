const mongoose = require("mongoose");

const sessionSchema = new mongoose.Schema({
  tokenHash: { type: String, required: true, unique: true, index: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  device: { type: String, default: "Unknown device", maxlength: 100 },
  lastActiveAt: { type: Date, default: Date.now },
  revokedAt: { type: Date, default: null },
}, { timestamps: true });

sessionSchema.index({ userId: 1, revokedAt: 1, lastActiveAt: -1 });

module.exports = mongoose.model("Session", sessionSchema);
