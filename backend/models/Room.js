
const mongoose = require("mongoose");

const roomSchema = new mongoose.Schema({
  roomName: { type: String, required: true, unique: true, trim: true },
  displayName: { type: String, trim: true, maxlength: 30, default: "" },
  icon: { type: String, enum: require("../config/roomIcons"), default: "users" },
  isPrivate: { type: Boolean, default: false },
  owner: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  inviteId: { type: String, unique: true, sparse: true },
  password: { type: String, select: false },
  description: { type: String, trim: true, default: "", maxlength: 280 },
  members: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
  admins: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
  adminsOnlyMessages: { type: Boolean, default: false },
  mutedMembers: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
  removedMembers: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
  bannedMembers: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
  isDirect: { type: Boolean, default: false },
  directKey: { type: String, unique: true, sparse: true },
  requestStatus: { type: String, enum: ["pending", "accepted", "declined", "cancelled"], default: "accepted" },
  requestedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
}, { timestamps: true });

roomSchema.index({ members: 1, roomName: 1 });
roomSchema.index({ removedMembers: 1, roomName: 1 });
roomSchema.index({ members: 1, isDirect: 1, requestStatus: 1, updatedAt: -1 });

module.exports = mongoose.model("Room", roomSchema);
