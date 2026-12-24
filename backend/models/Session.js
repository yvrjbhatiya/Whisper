const mongoose = require("mongoose");

// Sessions live in MongoDB rather than process memory, so Render restarts and
// deploys do not sign everybody out. Tokens are stored as SHA-256 digests.
const sessionSchema = new mongoose.Schema({
  tokenHash: { type: String, required: true, unique: true, index: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  device: { type: String, default: "Unknown device", maxlength: 100 },
  lastActiveAt: { type: Date, default: Date.now },
  revokedAt: { type: Date, default: null },
}, { timestamps: true });

module.exports = mongoose.model("Session", sessionSchema);
