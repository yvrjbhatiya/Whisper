const mongoose = require("mongoose");
const bcrypt = require("bcrypt");
const User = require("../models/User");
const Session = require("../models/Session");
const DeviceToken = require("../models/DeviceToken");
const Message = require("../models/Message");
const Voice = require("../models/Voice");
const Attachment = require("../models/Attachment");
const Room = require("../models/Room");
const { firebaseAuth, verifyFirebaseToken } = require("../config/firebaseAdmin");
const gate = require("../config/activityGate");

// MongoDB cleanup is transactional. Firebase deletion is retried until it
// succeeds; the account is already disabled and its sessions removed.
async function finishFirebaseDeletion(user) {
  if (user.firebaseUid) {
    try { await firebaseAuth().deleteUser(user.firebaseUid); }
    catch (error) { if (error.code !== "auth/user-not-found") throw error; }
  }
  await User.deleteOne({ _id: user._id, deletionPending: true });
}

async function cleanup(userId, io) {
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const user = await User.findById(userId).session(session);
      if (!user || user.isDeleted) throw new Error("Account is no longer available.");

      // Historical messages did not store author IDs and usernames could change.
      // No username-only rule can prove who authored those messages.
      if (await Message.exists({ userId: null }).session(session)) {
        const error = new Error("Some older messages cannot be safely attributed to an account. Contact the Whisper administrator before deleting this account.");
        error.status = 409;
        throw error;
      }

      const directRooms = await Room.find({ isDirect: true, members: userId }).select("roomName").session(session).lean();
      const directNames = directRooms.map((room) => room.roomName);
      const removedMessages = { $or: [{ userId }, { originUserId: userId }, { system: true, systemTargets: userId }, { room: { $in: directNames } }] };
      for (;;) {
        const batch = await Message.find(removedMessages).select("_id attachment.id voice.id").limit(500).session(session).lean();
        if (!batch.length) break;
        const ids = batch.map((message) => message._id);
        const attachmentIds = batch.map((message) => message.attachment?.id).filter(Boolean);
        const voiceIds = batch.map((message) => message.voice?.id).filter(Boolean);
        await Message.updateMany({ "replyTo.id": { $in: ids } }, { $unset: { replyTo: 1 } }, { session });
        await User.updateMany({ hiddenMessages: { $in: ids } }, { $pull: { hiddenMessages: { $in: ids } } }, { session });
        if (attachmentIds.length) await Attachment.deleteMany({ _id: { $in: attachmentIds } }, { session });
        if (voiceIds.length) await Voice.deleteMany({ _id: { $in: voiceIds } }, { session });
        await Message.deleteMany({ _id: { $in: ids } }, { session });
      }
      await Voice.deleteMany({ $or: [{ userId }, { room: { $in: directNames } }] }, { session });
      await Attachment.deleteMany({ $or: [{ userId }, { room: { $in: directNames } }] }, { session });
      await Room.deleteMany({ isDirect: true, members: userId }, { session });
      await Message.updateMany({ $or: [{ readBy: userId }, { deliveredTo: userId }, { "reactions.userIds": userId }] }, { $pull: { readBy: userId, deliveredTo: userId, "reactions.$[].userIds": userId } }, { session });
      await User.updateMany({}, { $pull: { blockedUsers: userId, pinnedRooms: { $in: directNames }, mutedRooms: { $in: directNames }, clearedRooms: { room: { $in: directNames } } } }, { session });
      await Session.deleteMany({ userId }, { session });
      await DeviceToken.deleteMany({ userId }, { session });

      const groups = await Room.find({ isDirect: { $ne: true }, $or: [{ members: userId }, { admins: userId }, { owner: userId }, { bannedMembers: userId }, { mutedMembers: userId }, { removedMembers: userId }] }).session(session);
      for (const room of groups) {
        const keep = (ids) => (ids || []).filter((id) => String(id) !== String(userId));
        room.members = keep(room.members);
        room.admins = keep(room.admins);
        room.bannedMembers = keep(room.bannedMembers);
        room.mutedMembers = keep(room.mutedMembers);
        room.removedMembers = keep(room.removedMembers);
        if (String(room.owner) === String(userId)) {
          room.owner = room.admins[0] || room.members[0] || null;
          if (room.owner && !room.admins.some((id) => String(id) === String(room.owner))) room.admins.push(room.owner);
        }
        await room.save({ session });
      }
      // A temporary disabled record is retained only until Firebase deletion succeeds.
      await User.updateOne({ _id: userId }, {
        $set: { username: `deleted_${userId}`, displayName: "Account deleted", bio: "", avatar: "", blockedUsers: [], clearedRooms: [], pinnedRooms: [], mutedRooms: [], hiddenMessages: [], isDeleted: true, deletionPending: true },
        $unset: { email: 1, password: 1, lastSeen: 1 },
      }, { session });
    });
  } finally { await session.endSession(); }

  io?.in(`user:${userId}`).disconnectSockets(true);
  io?.emit("accountDeleted", { userId: String(userId) });
  const user = await User.findById(userId);
  try { await finishFirebaseDeletion(user); }
  catch (error) { console.error("Firebase account deletion will be retried:", error.code || error.message); }
}

exports.deleteAccount = async (req, res) => {
  try {
    // The activity gate is process-local. Do not claim complete deletion on a
    // horizontally scaled deployment, where other instances could write while
    // cleanup is running. An operator must explicitly confirm this topology.
    if (process.env.ACCOUNT_DELETION_SINGLE_INSTANCE !== "true") return res.status(503).json({ error: "Account deletion is not enabled on this server yet. Contact the Whisper administrator." });
    if (req.user.firebaseUid) {
      const token = req.get("authorization")?.replace(/^Bearer\s+/i, "");
      const decoded = await verifyFirebaseToken(token, true);
      if (decoded.uid !== req.user.firebaseUid || !decoded.auth_time || Date.now() / 1000 - decoded.auth_time > 300) return res.status(403).json({ error: "Please confirm your password again before deleting your account." });
      // Fail before modifying MongoDB if Firebase Admin is unavailable.
      await firebaseAuth().getUser(req.user.firebaseUid);
    } else if (!req.user.password || !(await bcrypt.compare(String(req.body?.password || ""), req.user.password))) {
      return res.status(403).json({ error: "Your password is incorrect." });
    }
    await gate.runExclusive(() => cleanup(req.user._id, req.app.get("io")));
    return res.json({ success: true });
  } catch (error) {
    console.error("Account deletion failed:", error.message);
    return res.status(error.status || 503).json({ error: error.status ? error.message : "Account deletion could not be completed. Please try again later." });
  }
};

exports.retryPendingDeletions = async () => {
  const pending = await User.find({ deletionPending: true }).select("firebaseUid deletionPending").limit(50);
  for (const user of pending) {
    try { await finishFirebaseDeletion(user); }
    catch (error) { console.error("Pending Firebase deletion failed:", error.code || error.message); }
  }
};
