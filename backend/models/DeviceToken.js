const mongoose = require("mongoose");

const deviceTokenSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  token: { type: String, required: true, unique: true, trim: true },
  platform: { type: String, enum: ["android", "web"], default: "android" },
  sessionId: { type: mongoose.Schema.Types.ObjectId, ref: "Session", index: true },
  notificationCredentialHash: { type: String, index: true },
}, { timestamps: true });

module.exports = mongoose.model("DeviceToken", deviceTokenSchema);
