const mongoose = require("mongoose");

const userSchema = new mongoose.Schema({
  username: { type: String, required: true, unique: true, trim: true, lowercase: true },
  email: { type: String, unique: true, sparse: true, trim: true, lowercase: true },
  password: { type: String, required: true },
  passwordReset: {
    codeHash: String,
    expiresAt: Date,
    requestedAt: Date,
    attempts: { type: Number, default: 0 },
  },
  displayName: { type: String, trim: true, maxlength: 40 },
  bio: { type: String, trim: true, maxlength: 180, default: "" },
  avatar: { type: String, trim: true, default: "" },
  // Each user can clear a conversation without removing messages for anyone else.
  clearedRooms: [{
    room: { type: String, required: true },
    clearedAt: { type: Date, required: true },
  }],
  lastSeen: { type: Date }, // set whenever the user's last connection closes
}, { timestamps: true });

module.exports = mongoose.model("User", userSchema);
