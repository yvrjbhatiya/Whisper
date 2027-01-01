const User = require("../models/User");
const Session = require("../models/Session");
const bcrypt = require("bcrypt");
const crypto = require("crypto");
const mongoose = require("mongoose");
const AVATARS = require("../config/avatars");
const { verifyFirebaseToken, firebaseAuth, localAuthTest } = require("../config/firebaseAdmin");
const DeviceToken = require("../models/DeviceToken");
const { userRoom, memberRooms, chatSyncActiveRoom } = require("../config/socketRooms");
const profileCache = require("../services/redisRuntime");
const { logError } = require("../services/safeLog");
const { privacySettings: accountPrivacy, privacyPatch, visible, profileContacts } = require("../services/privacy");
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const hashToken = (token) => crypto.createHash("sha256").update(token).digest("hex");
const invalidFirebaseToken = (error) => [
  "auth/argument-error", "auth/invalid-id-token", "auth/id-token-expired", "auth/id-token-revoked",
  "auth/user-disabled", "auth/user-not-found",
].includes(error.code);
const publicUser = (user) => ({ id: user._id, profileRevision: user.profileRevision || 0, username: user.username, email: user.email || "", displayName: user.displayName || user.username, bio: user.bio || "", avatar: user.avatar || "", privacySettings: accountPrivacy(user), blockedUsers: (user.blockedUsers || []).map(String), mutedRooms: user.mutedRooms || [], notificationSettings: { enabled: user.notificationSettings?.enabled !== false, direct: user.notificationSettings?.direct !== false, rooms: user.notificationSettings?.rooms !== false, sender: user.notificationSettings?.sender !== false, previews: user.notificationSettings?.previews !== false } });
const publicProfile = (user, viewerId, contact = false) => ({
  id: user._id, username: user.isDeleted ? "" : user.username, displayName: user.displayName || user.username,
  isDeleted: Boolean(user.isDeleted),
  bio: visible(user, "bio", viewerId, contact) ? user.bio || "" : "",
  avatar: visible(user, "avatar", viewerId, contact) ? user.avatar || "" : "",
});
const projectProfiles = async (users, viewer) => {
  const contacts = await profileContacts(users, viewer);
  return users.map((user) => publicProfile(user, viewer, contacts.has(String(user._id))));
};
exports.projectProfiles = projectProfiles;
exports.publicProfile = publicProfile;
exports.publicUser = publicUser;

function notifyAccountChange(io, account) {
  if (!io) return;
  const { id, profileRevision, username, displayName, bio, avatar, privacySettings, notificationSettings, blockedUsers } = publicUser(account);
  io.to(userRoom(id)).except(chatSyncActiveRoom).emit("accountSettingsUpdated", {
    id, profileRevision, username, displayName, bio, avatar, privacySettings, notificationSettings, blockedUsers,
  });
}
const createSession = async (user) => {
  const token = crypto.randomBytes(32).toString("hex");
  await Session.create({ tokenHash: hashToken(token), userId: user._id });
  return token;
};
const deviceName = (agent = "") => {
  const os = /Android/i.test(agent) ? "Android" : /iPhone|iPad/i.test(agent) ? "iPhone or iPad" : /Windows/i.test(agent) ? "Windows" : /Macintosh/i.test(agent) ? "Mac" : /Linux/i.test(agent) ? "Linux" : "Unknown device";
  const browser = /Edg\//i.test(agent) ? "Edge" : /Firefox\//i.test(agent) ? "Firefox" : /Chrome\//i.test(agent) && !/; wv\)/i.test(agent) ? "Chrome" : /Safari\//i.test(agent) && !/Chrome\//i.test(agent) ? "Safari" : "";
  return browser ? `${os} · ${browser}` : os;
};
exports.getSession = async (token, agent = "", checkRevoked = false) => {
  if (typeof token !== "string" || !token || token.length > 8192 || /\s/.test(token)) return null;
  const opaque = /^[a-f0-9]{64}$/i.test(token);
  if (!opaque && !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token) &&
      !(localAuthTest() && /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.$/.test(token))) return null;
  let session = opaque ? await Session.findOne({ tokenHash: hashToken(token) }) : null;
  let user;
  if (opaque) {
    if (!session || session.revokedAt) return null;
    user = await User.findOne({ _id: session.userId, isDeleted: { $ne: true } });
  } else {
    let decoded;
    try { decoded = await verifyFirebaseToken(token, checkRevoked); }
    catch (error) {
      if (invalidFirebaseToken(error)) return null;
      throw error;
    }
    if (!Number.isSafeInteger(decoded.auth_time)) return null;
    const tokenHash = hashToken(`firebase:${decoded.uid}:${decoded.auth_time}`);
    [user, session] = await Promise.all([
      User.findOne({ firebaseUid: decoded.uid, isDeleted: { $ne: true } }),
      Session.findOne({ tokenHash }),
    ]);
    if (!user) return null;
    if (!session) {
      try { if (!checkRevoked) await verifyFirebaseToken(token, true); }
      catch (error) {
        if (invalidFirebaseToken(error)) return null;
        throw error;
      }
      try {
        session = await Session.findOneAndUpdate({ tokenHash }, { $setOnInsert: { tokenHash, userId: user._id, device: deviceName(agent), lastActiveAt: new Date() } }, { upsert: true, new: true });
      } catch (error) {
        if (error.code !== 11000) throw error;
        session = await Session.findOne({ tokenHash });
      }
    }
  }
  if (!user || !session || session.revokedAt || String(session.userId) !== String(user._id)) return null;
  const device = agent && (!session.device || session.device === "Unknown device") ? deviceName(agent) : null;
  const recognized = device && device !== "Unknown device";
  if (Date.now() - new Date(session.lastActiveAt || 0).getTime() > 300000 || recognized) {
    await Session.updateOne({ _id: session._id, revokedAt: null }, { $set: { lastActiveAt: new Date(), ...(recognized && { device }) } });
  }
  return { user, session, firebaseAuthenticated: !opaque };
};
exports.getSessionUser = async (token, agent) => (await exports.getSession(token, agent))?.user || null;

exports.authenticate = async (req, res, next) => {
  try {
    const token = req.get("authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1];
    const result = await exports.getSession(token, req.get("user-agent"));
    if (!result) return res.status(401).json({ error: "Please sign in again." });
    req.user = result.user;
    req.authSession = result.session;
    req.firebaseAuthenticated = result.firebaseAuthenticated;
    next();
  } catch (error) {
    logError("Authentication lookup failed", error);
    res.status(503).json({ error: "Sign in is temporarily unavailable. Please try again." });
  }
};

exports.signup = async (req, res) => {
  try {
    const username = req.body.username?.trim().toLowerCase();
    const email = String(req.body.email || "").trim().toLowerCase();
    const { password } = req.body;
    if (!/^[a-z0-9_]{3,24}$/.test(username || "")) return res.status(400).json({ error: "Use 3–24 letters, numbers, or underscores for your username." });
    if (!EMAIL_RE.test(email)) return res.status(400).json({ error: "Enter a valid email address." });
    if (!password || password.length < 8) return res.status(400).json({ error: "Password must be at least 8 characters." });
    if (await User.exists({ username })) return res.status(409).json({ error: "That username is already taken." });
    if (await User.exists({ email })) return res.status(409).json({ error: "That email is already in use." });
    const user = await User.create({ username, email, password: await bcrypt.hash(password, 12), displayName: username });
    res.status(201).json({ user: publicUser(user) });
  } catch { res.status(500).json({ error: "Could not create account." }); }
};

exports.login = async (req, res) => {
  try {
    const username = String(req.body.username ?? req.body.identity ?? "").trim().toLowerCase();
    const { password } = req.body;
    const user = await User.findOne({ username });
    if (!user || user.isDeleted || !password) return res.status(401).json({ error: "Incorrect username or password." });
    if (user.firebaseUid) {
      const auth = firebaseAuth();
      const firebaseUser = await auth.getUser(user.firebaseUid);
      if (!firebaseUser.email) return res.status(401).json({ error: "Incorrect username or password." });
      const apiKey = process.env.FIREBASE_WEB_API_KEY || "AIzaSyDhp0T96Kird7Wfs4xm6DPyZoygCiP5Oz4";
      const response = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(apiKey)}`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: firebaseUser.email, password, returnSecureToken: true }),
      });
      if (!response.ok) {
        if (response.status >= 500 || response.status === 429) return res.status(503).json({ error: "Sign in is temporarily unavailable. Please try again." });
        return res.status(401).json({ error: "Incorrect username or password." });
      }
      const result = await response.json();
      const decoded = await verifyFirebaseToken(result.idToken);
      if (decoded.uid !== user.firebaseUid) return res.status(401).json({ error: "Incorrect username or password." });
      return res.json({ firebaseCustomToken: await auth.createCustomToken(decoded.uid), user: publicUser(user) });
    }
    if (!user.password || !(await bcrypt.compare(password, user.password))) return res.status(401).json({ error: "Incorrect username or password." });
    if (user.email) {
      try {
        const auth = firebaseAuth();
        let firebaseUser;
        try {
          await auth.getUserByEmail(user.email);
          throw new Error("The email is already associated with a Firebase account.");
        } catch (error) {
          if (error.code !== "auth/user-not-found") throw error;
          firebaseUser = await auth.createUser({ uid: String(user._id), email: user.email, password });
        }
        if (user.firebaseUid !== firebaseUser.uid) {
          user.firebaseUid = firebaseUser.uid;
          await user.save();
        }
        return res.json({ firebaseCustomToken: await auth.createCustomToken(firebaseUser.uid), user: publicUser(user) });
      } catch (error) {
        logError("Firebase migration failed", error);
      }
    }
    res.json({ token: await createSession(user), user: publicUser(user) });
  } catch (error) {
    if (error.code === "FIREBASE_ADMIN_UNCONFIGURED") {
      console.error("Firebase login unavailable. Set FIREBASE_SERVICE_ACCOUNT_JSON in the backend environment.");
      const message = process.env.NODE_ENV === "production"
        ? "Sign in is temporarily unavailable. Please try again."
        : "Firebase sign-in requires FIREBASE_SERVICE_ACCOUNT_JSON in the backend environment.";
      return res.status(503).json({ error: message });
    }
    logError("Login failed", error);
    return res.status(500).json({ error: "Could not sign in." });
  }
};

exports.firebaseSignup = async (req, res) => {
  try {
    const decoded = await verifyFirebaseToken(req.body?.token, true);
    const username = String(req.body?.username || "").trim().toLowerCase();
    const email = String(decoded.email || "").trim().toLowerCase();
    if (!/^[a-z0-9_]{3,24}$/.test(username)) return res.status(400).json({ error: "Use 3–24 letters, numbers, or underscores for your username." });
    if (!EMAIL_RE.test(email)) return res.status(400).json({ error: "Firebase did not provide a valid email address." });
    if (await User.exists({ $or: [{ username }, { email }, { firebaseUid: decoded.uid }] })) return res.status(409).json({ error: "That username or email is already in use." });
    const user = await User.create({ username, email, firebaseUid: decoded.uid, displayName: username });
    res.status(201).json({ user: publicUser(user) });
  } catch (error) {
    logError("Firebase signup failed", error);
    res.status(401).json({ error: "Firebase sign-up could not be verified." });
  }
};

exports.me = (req, res) => res.json({ user: publicUser(req.user) });
exports.prepareEmailChange = async (req, res) => {
  try {
    if (!req.user.firebaseUid) return res.status(400).json({ error: "Sign in with a Firebase account to change your email." });
    const email = String(req.body?.email || "").trim().toLowerCase();
    if (!EMAIL_RE.test(email) || email.length > 254) return res.status(400).json({ error: "Enter a valid email address." });
    if (await User.exists({ email, _id: { $ne: req.user._id } })) return res.status(409).json({ error: "That email cannot be used." });
    return res.json({ success: true });
  } catch { return res.status(500).json({ error: "Couldn't check that email." }); }
};

exports.syncVerifiedEmail = async (req, res) => {
  try {
    if (!req.user.firebaseUid) return res.status(400).json({ error: "This account is not linked to Firebase." });
    const account = await firebaseAuth().getUser(req.user.firebaseUid);
    const email = String(account.email || "").trim().toLowerCase();
    if (!account.emailVerified || !EMAIL_RE.test(email)) return res.status(400).json({ error: "Your email change has not been verified yet." });
    const expectedEmail = String(req.body?.expectedEmail || "").trim().toLowerCase();
    if (expectedEmail && expectedEmail !== email) return res.status(400).json({ error: "Your new email has not been verified yet. Open the link in your new inbox first." });
    if (email !== req.user.email) {
      if (await User.exists({ email, _id: { $ne: req.user._id } })) return res.status(409).json({ error: "This verified email conflicts with another Whisper account. Contact the app administrator." });
      req.user.email = email;
      await req.user.save();
    }
    return res.json({ user: publicUser(req.user) });
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ error: "This verified email conflicts with another Whisper account. Contact the app administrator." });
    logError("Email synchronization failed", error);
    return res.status(503).json({ error: "Couldn't check your verified email. Please try again." });
  }
};
exports.searchUsers = async (req, res) => {
  try {
  const query = String(req.query.q || "").trim().replace(/^@/, "").slice(0, 40);
  if (!query) return res.json({ users: [] });
  const pattern = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const users = await User.find({ _id: { $ne: req.user._id, $nin: req.user.blockedUsers || [] }, blockedUsers: { $ne: req.user._id }, isDeleted: { $ne: true }, $or: [{ username: { $regex: pattern, $options: "i" } }, { displayName: { $regex: pattern, $options: "i" } }] }).select("username displayName avatar privacySettings").limit(20).lean();
  res.json({ users: await projectProfiles(users, req.user._id) });
  } catch { res.status(500).json({ error: "Couldn't search users." }); }
};
exports.lookupUsername = async (req, res) => {
  const username = String(req.query.username || "").trim().replace(/^@/, "").toLowerCase();
  if (!/^[a-z0-9_]{3,24}$/.test(username)) return res.status(400).json({ error: "Enter a complete username (3–24 letters, numbers or underscores)." });
  const peer = await User.findOne({ username, isDeleted: { $ne: true } }).select("username displayName avatar privacySettings blockedUsers").lean();
  if (!peer || String(peer._id) === String(req.user._id) || (peer.blockedUsers || []).some((id) => String(id) === String(req.user._id)) || (req.user.blockedUsers || []).some((id) => String(id) === String(peer._id))) return res.status(404).json({ error: "User not found or unavailable." });
  const Room = require("../models/Room");
  const directKey = [String(req.user._id), String(peer._id)].sort().join(":");
  const room = await Room.findOne({ directKey }).select("requestStatus requestedBy").lean();
  let status = "new";
  if (room?.requestStatus === "pending") status = String(room.requestedBy) === String(req.user._id) ? "outgoing" : "incoming";
  else if (room && (!room.requestStatus || room.requestStatus === "accepted")) status = "accepted";
  else if (room?.requestStatus === "declined" && String(room.requestedBy) === String(req.user._id)) status = "unavailable";
  res.json({ user: { id: peer._id, username: peer.username, displayName: peer.displayName || peer.username, avatar: (await projectProfiles([peer], req.user._id))[0].avatar }, status });
};
exports.registerPushToken = async (req, res) => {
  const token = String(req.body?.token || "").trim();
  const platform = req.body?.platform === "web" ? "web" : "android";
  if (token.length < 40 || token.length > 4096) return res.status(400).json({ error: "That notification token isn't valid." });
  const userId = req.user._id, sessionId = req.authSession._id;
  const update = [{ $set: {
    userId, sessionId, platform, createdAt: { $ifNull: ["$createdAt", "$$NOW"] },
    notificationCredentialHash: { $cond: [
      { $and: [{ $eq: ["$userId", userId] }, { $eq: ["$sessionId", sessionId] }, { $eq: ["$platform", platform] }] },
      "$notificationCredentialHash", "$$REMOVE",
    ] },
  } }];
  try { await DeviceToken.updateOne({ token }, update, { upsert: true, updatePipeline: true }); }
  catch (error) {
    if (error.code !== 11000) throw error;
    await DeviceToken.updateOne({ token }, update, { updatePipeline: true });
  }
  res.json({ success: true, sessionId: String(req.authSession._id) });
};

exports.issueNotificationCredential = async (req, res) => {
  const deviceToken = String(req.body?.token || "");
  const credential = `wn_${crypto.randomBytes(32).toString("hex")}`;
  const device = await DeviceToken.findOneAndUpdate(
    { token: deviceToken, platform: "android", userId: req.user._id, sessionId: req.authSession._id },
    { $set: { notificationCredentialHash: hashToken(credential) } },
    { new: true },
  );
  if (!device) return res.status(403).json({ error: "Notification device unavailable." });
  res.json({ credential, sessionId: String(req.authSession._id) });
};

exports.authenticateNotificationAction = async (req, res, next) => {
  const token = req.get("authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1] || "";
  if (!token.startsWith("wn_")) return exports.authenticate(req, res, next);
  if (!/^wn_[a-f0-9]{64}$/.test(token)) return res.status(401).json({ error: "Please sign in again." });
  try {
    const device = await DeviceToken.findOne({ notificationCredentialHash: hashToken(token), platform: "android" });
    const session = device?.sessionId && await Session.findOne({ _id: device.sessionId, userId: device.userId, revokedAt: null });
    const user = session && await User.findOne({ _id: device.userId, isDeleted: { $ne: true } });
    if (!user) return res.status(401).json({ error: "Please sign in again." });
    req.user = user;
    req.authSession = session;
    req.notificationDevice = device;
    next();
  } catch (error) {
    logError("Notification authentication failed", error);
    res.status(503).json({ error: "Sign in is temporarily unavailable." });
  }
};
exports.refreshNotificationToken = async (req, res) => {
  const token = String(req.body?.token || "").trim();
  if (!req.notificationDevice || token.length < 40 || token.length > 4096) return res.status(400).json({ error: "Invalid notification device." });
  try {
    const result = await DeviceToken.updateOne({ _id: req.notificationDevice._id,
      notificationCredentialHash: req.notificationDevice.notificationCredentialHash, sessionId: req.authSession._id }, { $set: { token } });
    if (!result.matchedCount) return res.status(401).json({ error: "Notification session changed." });
    res.json({ success: true });
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ error: "Notification token is already in use." });
    throw error;
  }
};
exports.removePushToken = async (req, res) => {
  const token = String(req.body?.token || "").trim();
  if (token) await DeviceToken.deleteOne({ token, userId: req.user._id, sessionId: req.authSession._id });
  res.json({ success: true });
};
exports.toggleBlock = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.userId)) return res.status(404).json({ error: "User not found." });
    const target = await User.findById(req.params.userId).select("_id");
    if (!target) return res.status(404).json({ error: "User not found." });
    if (String(target._id) === String(req.user._id)) return res.status(400).json({ error: "You can't block yourself." });
    const alreadyBlocked = (req.user.blockedUsers || []).some((id) => String(id) === String(target._id));
    const blocked = typeof req.body?.blocked === "boolean" ? req.body.blocked : !alreadyBlocked;
    const account = await User.findOneAndUpdate({ _id: req.user._id, isDeleted: { $ne: true } }, {
      [blocked ? "$addToSet" : "$pull"]: { blockedUsers: target._id }, $inc: { profileRevision: 1 },
    }, { returnDocument: "after" });
    if (!account) return res.status(401).json({ error: "Account unavailable." });
    req.app.get("io")?.to([userRoom(req.user._id), userRoom(target._id)]).emit("directBlockUpdated");
    notifyAccountChange(req.app.get("io"), account);
    res.json({ blocked, user: publicUser(account) });
  } catch { res.status(500).json({ error: "Couldn't update this privacy setting." }); }
};
exports.logout = async (req, res) => {
  await revokeSession(req, req.authSession._id);
  res.json({ success: true });
};
const revokeSession = async (req, id) => {
  const result = await Session.updateOne({ _id: id, userId: req.user._id, revokedAt: null }, { $set: { revokedAt: new Date() } });
  if (!result.matchedCount) return false;
  const sockets = req.app.get("io")?.in(`session:${id}`);
  sockets?.emit("sessionRevoked");
  sockets?.disconnectSockets(true);
  await DeviceToken.deleteMany({ sessionId: id, userId: req.user._id });
  return true;
};
exports.listSessions = async (req, res) => {
  const sessions = await Session.find({ userId: req.user._id, revokedAt: null }).sort({ lastActiveAt: -1 }).select("device createdAt lastActiveAt").lean();
  res.json({ devices: sessions.map((session) => ({ id: session._id, device: session.device || "Unknown device", lastActiveAt: session.lastActiveAt || session.createdAt, current: String(session._id) === String(req.authSession._id) })) });
};
exports.revokeSession = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ error: "Device not found." });
  if (!(await revokeSession(req, req.params.id))) return res.status(404).json({ error: "Device not found." });
  res.json({ success: true });
};
exports.revokeOtherSessions = async (req, res) => {
  const token = req.get("authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!token || !req.user.firebaseUid) return res.status(403).json({ error: "Sign in with Firebase to log out other devices." });
  let identity;
  try { identity = await verifyFirebaseToken(token, true); }
  catch (error) {
    if (!error.code?.startsWith("auth/")) throw error;
    return res.status(403).json({ error: "Confirm your password and try again." });
  }
  const age = Math.floor(Date.now() / 1000) - identity.auth_time;
  if (identity.uid !== req.user.firebaseUid || !Number.isSafeInteger(age) || age < 0 || age > 300) {
    return res.status(403).json({ error: "Confirm your password and try again." });
  }
  const filter = { userId: req.user._id, revokedAt: null, _id: { $ne: req.authSession._id } };
  const sessions = await Session.find(filter).select("_id").lean();
  const ids = sessions.map(({ _id }) => _id);
  if (ids.length) {
    await Session.updateMany({ ...filter, _id: { $in: ids } }, { $set: { revokedAt: new Date() } });
    const sockets = req.app.get("io")?.in(ids.map((id) => `session:${id}`));
    sockets?.emit("sessionRevoked");
    sockets?.disconnectSockets(true);
    await DeviceToken.deleteMany({ userId: req.user._id, sessionId: { $in: ids } });
  }
  res.json({ success: true });
};
exports.updateProfile = async (req, res) => {
  try {
    const { username, email, displayName, bio, avatar, notificationSettings, privacySettings } = req.body;

    if (typeof username === "string" && username.trim().toLowerCase() !== req.user.username) {
      const nextUsername = username.trim().toLowerCase();
      if (!/^[a-z0-9_]{3,24}$/.test(nextUsername)) return res.status(400).json({ error: "Use 3–24 letters, numbers, or underscores." });
      if (await User.exists({ username: nextUsername })) return res.status(409).json({ error: "That username is already taken." });
      req.user.username = nextUsername;
    }
    if (typeof email === "string" && email.trim().toLowerCase() !== (req.user.email || "")) {
      if (req.user.firebaseUid) return res.status(400).json({ error: "Changing the sign-in email is not available here." });
      const nextEmail = email.trim().toLowerCase();
      if (!EMAIL_RE.test(nextEmail)) return res.status(400).json({ error: "Enter a valid email address." });
      if (await User.exists({ email: nextEmail, _id: { $ne: req.user._id } })) return res.status(409).json({ error: "That email is already in use." });
      req.user.email = nextEmail;
    }
    if (typeof displayName === "string") {
      const name = displayName.trim();
      if (!name || name.length > 40) return res.status(400).json({ error: "Name must be 1–40 characters." });
      req.user.displayName = name;
    }
    if (typeof bio === "string") {
      if (bio.trim().length > 180) return res.status(400).json({ error: "Bio can be at most 180 characters." });
      req.user.bio = bio.trim();
    }
    if (typeof avatar === "string") {
      if (avatar && !AVATARS.includes(avatar)) return res.status(400).json({ error: "Choose one of the available avatars." });
      req.user.avatar = avatar;
    }
    const changes = {};
    if (notificationSettings && typeof notificationSettings === "object") {
      for (const field of ["enabled", "direct", "rooms", "sender", "previews"]) {
        if (!Object.hasOwn(notificationSettings, field)) continue;
        if (typeof notificationSettings[field] !== "boolean") return res.status(400).json({ error: "Invalid notification setting." });
        changes["notificationSettings." + field] = notificationSettings[field];
      }
    }
    if (privacySettings !== undefined) {
      const patch = privacyPatch(privacySettings);
      if (!patch) return res.status(400).json({ error: "Invalid privacy setting." });
      for (const [field, value] of Object.entries(patch)) changes["privacySettings." + field] = value;
    }

    for (const key of ["username", "email", "displayName", "bio", "avatar"]) {
      if (typeof req.body[key] === "string") changes[key] = req.user.get(key);
    }
    const account = await User.findOneAndUpdate({ _id: req.user._id, isDeleted: { $ne: true } },
      { $set: changes, $inc: { profileRevision: 1 } }, { returnDocument: "after", runValidators: true });
    if (!account) return res.status(401).json({ error: "Account unavailable." });
    const visibility = ["avatar", "bio", "online", "lastSeen", "except"].some(k => Object.hasOwn(changes, "privacySettings." + k));
    const io = req.app.get("io");
    notifyAccountChange(io, account);
    if (io && (visibility || ["username", "displayName", "bio", "avatar"].some(k => Object.hasOwn(changes, k)))) {
      const Room = require("../models/Room");
      void Room.find({ members: req.user._id, bannedMembers: { $ne: req.user._id },
        requestStatus: { $nin: ["pending", "declined", "cancelled"] } }).select("members bannedMembers").limit(500).lean()
        .then((rooms) => {
          const targets = [...new Set([userRoom(req.user._id), ...rooms.flatMap(memberRooms)])];
          const profile = publicProfile(account);
          if (account.blockedUsers?.length) { profile.bio = ""; profile.avatar = ""; }
          io.to(targets).except(chatSyncActiveRoom).emit("profileUpdated", profile);
          if (visibility) {
            io.to(targets).emit("privacyUpdated", { id: String(req.user._id) });
          }
        }).catch((error) => logError("Profile broadcast failed", error));
    }
    res.json({ user: publicUser(account) });
  } catch { res.status(500).json({ error: "Could not update profile." }); }
};

exports.getProfile = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ error: "User not found." });
    const [profile] = await readProfiles([req.params.id.toLowerCase()], req.user._id);
    if (!profile) return res.status(404).json({ error: "User not found." });
    res.json({ profile });
  } catch { res.status(500).json({ error: "Could not load profile." }); }
};

exports.getCommonGroups = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ error: "User not found." });
  const Room = require("../models/Room");
  const groups = await Room.find({ isDirect: { $ne: true }, members: { $all: [req.user._id, new mongoose.Types.ObjectId(req.params.id)] }, bannedMembers: { $nin: [req.user._id, new mongoose.Types.ObjectId(req.params.id)] } }).select("roomName displayName icon").sort({ roomName: 1 }).lean();
  res.json({ groups: groups.map((room) => ({ name: room.roomName, displayName: room.displayName || room.roomName, icon: room.icon || "users" })) });
};

async function readProfiles(ids, viewer) {
  if (!ids.length) return [];
  const filter = { _id: { $in: ids }, isDeleted: { $ne: true } };
  const load = (names) => User.find({ ...filter, _id: { $in: names } })
    .select("username displayName bio avatar privacySettings blockedUsers isDeleted updatedAt").lean();
  if (!profileCache.available()) return projectProfiles(await load(ids), viewer);
  const profileKey = (user) => profileCache.key("profile", user._id, user.updatedAt?.toISOString(),
    user.privacySettings?.avatar, user.privacySettings?.bio);
  const revisions = await User.find(filter).select("updatedAt privacySettings blockedUsers").lean();
  const keys = new Map(revisions.filter((user) => user.updatedAt && String(user._id) !== String(viewer) &&
      !user.blockedUsers?.length && !["avatar", "bio"].some((field) =>
        ["contacts", "except"].includes(user.privacySettings?.[field])))
    .map((user) => [String(user._id), profileKey(user)]));
  const values = keys.size ? await profileCache.run((client) => client.mGet([...keys.values()])) : [];
  const cached = new Map();
  [...keys.keys()].forEach((id, index) => {
    try { if (values?.[index]) cached.set(id, JSON.parse(values[index])); } catch {}
  });
  const misses = revisions.map((user) => String(user._id)).filter((id) => !cached.has(id));
  if (misses.length) {
    const rows = await load(misses);
    const writes = [];
    const contacts = await profileContacts(rows, viewer);
    for (const user of rows) {
      const id = String(user._id);
      const profile = publicProfile(user, viewer, contacts.has(id));
      cached.set(id, profile);
      if (keys.get(id) && values !== undefined &&
          keys.get(id) === profileKey(user)) {
        writes.push([keys.get(id), JSON.stringify(profile)]);
      }
    }
    if (writes.length) await profileCache.run((client) => Promise.all(writes.map(([cacheKey, value]) =>
      client.set(cacheKey, value, { EX: 60 + Math.floor(Math.random() * 11) }))));
  }
  return revisions.map((user) => cached.get(String(user._id))).filter(Boolean);
}

exports.getProfiles = async (req, res) => {
  try {
    const ids = [...new Set(String(req.query.ids || "").toLowerCase().split(",").filter((id) => /^[a-f0-9]{24}$/.test(id)))].slice(0, 100);
    res.json({ profiles: await readProfiles(ids, req.user._id) });
  } catch { res.status(500).json({ error: "Could not load profiles." }); }
};
