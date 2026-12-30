const mongoose = require("mongoose");
const audience = ["everyone", "contacts", "except", "nobody"];

const userSchema = new mongoose.Schema({
  username: { type: String, required: true, unique: true, trim: true, lowercase: true },
  firebaseUid: { type: String, unique: true, sparse: true, trim: true },
  isDeleted: { type: Boolean, default: false },
  deletionPending: { type: Boolean, default: false },
  email: { type: String, unique: true, sparse: true, trim: true, lowercase: true },
  password: { type: String },
  displayName: { type: String, trim: true, maxlength: 40 },
  bio: { type: String, trim: true, maxlength: 180, default: "" },
  avatar: { type: String, trim: true, default: "" },
  profileRevision: { type: Number, default: 0 },
  privacySettings: {
    avatar: { type: String, enum: audience, default: "everyone" },
    bio: { type: String, enum: audience, default: "everyone" },
    lastSeen: { type: String, enum: audience, default: "contacts" },
    online: { type: String, enum: ["everyone", "lastSeen"], default: "everyone" },
    requests: { type: String, enum: audience, default: "everyone" },
    groups: { type: String, enum: audience, default: "everyone" },
    readReceipts: { type: Boolean, default: true },
    typing: { type: Boolean, default: true },
    except: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
  },
  blockedUsers: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
  notificationSettings: {
    enabled: { type: Boolean, default: true },
    direct: { type: Boolean, default: true },
    rooms: { type: Boolean, default: true },
    sender: { type: Boolean, default: true },
    previews: { type: Boolean, default: true },
  },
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
  lastSeen: { type: Date },
}, { timestamps: true });

module.exports = mongoose.model("User", userSchema);
