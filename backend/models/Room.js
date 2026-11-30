
const mongoose = require("mongoose");

const roomSchema = new mongoose.Schema({
  roomName: { type: String, required: true, unique: true, trim: true },
  isPrivate: { type: Boolean, default: false },
  owner: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  inviteId: { type: String, unique: true, sparse: true },
  password: { type: String, select: false },
  description: { type: String, trim: true, default: "", maxlength: 280 },
  members: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
  // The owner is an admin by default. Admins can manage the member list.
  admins: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
  // Banned people stay visible to moderators but cannot join or participate.
  bannedMembers: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
  isDirect: { type: Boolean, default: false },
  directKey: { type: String, unique: true, sparse: true },
}, { timestamps: true });

module.exports = mongoose.model("Room", roomSchema);
