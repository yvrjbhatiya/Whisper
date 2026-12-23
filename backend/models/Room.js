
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
  // The owner is an admin by default. Admins can manage the member list.
  admins: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
  adminsOnlyMessages: { type: Boolean, default: false },
  mutedMembers: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
  removedMembers: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
  // Banned people stay visible to moderators but cannot join or participate.
  bannedMembers: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
  isDirect: { type: Boolean, default: false },
  directKey: { type: String, unique: true, sparse: true },
  // Existing direct chats predate requests and remain accepted.
  requestStatus: { type: String, enum: ["pending", "accepted", "declined", "cancelled"], default: "accepted" },
  requestedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
}, { timestamps: true });

module.exports = mongoose.model("Room", roomSchema);
