const mongoose = require("mongoose");

const userSchema = new mongoose.Schema({
  username: { type: String, required: true, unique: true, trim: true, lowercase: true },
  firebaseUid: { type: String, unique: true, sparse: true, trim: true },
  isDeleted: { type: Boolean, default: false },
  deletionPending: { type: Boolean, default: false },
  email: { type: String, unique: true, sparse: true, trim: true, lowercase: true },
  // Legacy accounts retain this hash. Firebase accounts keep their password in Firebase.
  password: { type: String },
  displayName: { type: String, trim: true, maxlength: 40 },
  bio: { type: String, trim: true, maxlength: 180, default: "" },
  avatar: { type: String, trim: true, default: "" },
  privacySettings: {
    avatar: { type: String, enum: ["everyone", "nobody"], default: "everyone" },
    bio: { type: String, enum: ["everyone", "nobody"], default: "everyone" },
  },
  // Blocking is enforced by the API and socket handlers; it is never exposed
  // in public profiles.
  blockedUsers: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
  notificationSettings: {
    enabled: { type: Boolean, default: true },
    direct: { type: Boolean, default: true },
    rooms: { type: Boolean, default: true },
  },
  // Each user can clear a conversation without removing messages for anyone else.
  clearedRooms: [{
    room: { type: String, required: true },
    clearedAt: { type: Date, required: true },
    hidden: { type: Boolean, default: false },
    keepVisible: { type: Boolean, default: false },
    left: { type: Boolean, default: false },
  }],
  pinnedRooms: [{ type: String }],
  mutedRooms: [{ type: String }],
  hiddenMessages: [{ type: mongoose.Schema.Types.ObjectId, ref: "Message" }],
  lastSeen: { type: Date }, // set whenever the user's last connection closes
}, { timestamps: true });

module.exports = mongoose.model("User", userSchema);
