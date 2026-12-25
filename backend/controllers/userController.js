const User = require("../models/User");
const Session = require("../models/Session");
const bcrypt = require("bcrypt");
const crypto = require("crypto");
const mongoose = require("mongoose");
const AVATARS = require("../config/avatars");
const { verifyFirebaseToken, firebaseAuth } = require("../config/firebaseAdmin");
const DeviceToken = require("../models/DeviceToken");
const { userRoom } = require("../config/socketRooms");
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const hashToken = (token) => crypto.createHash("sha256").update(token).digest("hex");
// Full profile – only ever sent to the account owner.
const publicUser = (user) => ({ id: user._id, username: user.username, email: user.email || "", displayName: user.displayName || user.username, bio: user.bio || "", avatar: user.avatar || "", privacySettings: { avatar: user.privacySettings?.avatar || "everyone", bio: user.privacySettings?.bio || "everyone" }, blockedUsers: (user.blockedUsers || []).map(String), mutedRooms: user.mutedRooms || [], notificationSettings: { enabled: user.notificationSettings?.enabled !== false, direct: user.notificationSettings?.direct !== false, rooms: user.notificationSettings?.rooms !== false } });
// What *other* people may see: avatar, name, username, bio.
const publicProfile = (user, viewerId) => ({ id: user._id, username: user.isDeleted ? "" : user.username, displayName: user.displayName || user.username, isDeleted: Boolean(user.isDeleted), bio: String(user._id) === String(viewerId) || user.privacySettings?.bio !== "nobody" ? user.bio || "" : "", avatar: String(user._id) === String(viewerId) || user.privacySettings?.avatar !== "nobody" ? user.avatar || "" : "" });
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
exports.getSession = async (token, agent = "") => {
  if (!token) return null;
  let session = await Session.findOne({ tokenHash: hashToken(token) });
  let user;
  if (session) user = await User.findOne({ _id: session.userId, isDeleted: { $ne: true } });
  else {
  let decoded;
  try { decoded = await verifyFirebaseToken(token); }
  catch (error) {
    if (["auth/argument-error", "auth/invalid-id-token", "auth/id-token-expired", "auth/id-token-revoked", "auth/user-disabled", "auth/user-not-found"].includes(error.code)) return null;
    throw error;
  }
  user = await User.findOne({ firebaseUid: decoded.uid, isDeleted: { $ne: true } });
  if (!user || !Number.isSafeInteger(decoded.auth_time)) return null;
  const tokenHash = hashToken(`firebase:${decoded.uid}:${decoded.auth_time}`);
  try {
    session = await Session.findOneAndUpdate({ tokenHash }, { $setOnInsert: { tokenHash, userId: user._id, device: deviceName(agent), lastActiveAt: new Date() } }, { upsert: true, new: true });
  } catch (error) {
    if (error.code !== 11000) throw error;
    session = await Session.findOne({ tokenHash });
  }
  }
  if (!user || !session || session.revokedAt || String(session.userId) !== String(user._id)) return null;
  if (Date.now() - new Date(session.lastActiveAt || 0).getTime() > 300000 || (agent && (!session.device || session.device === "Unknown device"))) {
    await Session.updateOne({ _id: session._id, revokedAt: null }, { $set: { lastActiveAt: new Date(), ...(agent && (!session.device || session.device === "Unknown device") ? { device: deviceName(agent) } : {}) } });
  }
  return { user, session };
};
exports.getSessionUser = async (token, agent) => (await exports.getSession(token, agent))?.user || null;

exports.authenticate = async (req, res, next) => {
  try {
    const token = req.get("authorization")?.replace(/^Bearer\s+/i, "");
    const result = await exports.getSession(token, req.get("user-agent"));
    if (!result) return res.status(401).json({ error: "Please sign in again." });
    req.user = result.user;
    req.authSession = result.session;
    next();
  } catch (error) {
    console.error("Authentication lookup failed:", error.message);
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
    // Existing password accounts are migrated on their next legacy sign-in if
    // they already added a recovery email. The client exchanges this custom
    // token for a normal Firebase ID token.
    if (user.email) {
      try {
        const auth = firebaseAuth();
        let firebaseUser;
        try {
          await auth.getUserByEmail(user.email);
          // Email ownership alone must not grant access to an existing Firebase account.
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
        console.error("Firebase migration failed:", error.message);
      }
    }
    res.json({ token: await createSession(user), user: publicUser(user) });
  } catch { res.status(500).json({ error: "Could not sign in." }); }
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
    console.error("Firebase signup failed:", error.message);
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

// Read the current verified address from Firebase, never from the request body
// or a potentially stale token. This also handles a verification link opened
// on a different device.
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
    console.error("Email synchronization failed:", error.message);
    return res.status(503).json({ error: "Couldn't check your verified email. Please try again." });
  }
};
exports.searchUsers = async (req, res) => {
  try {
  const query = String(req.query.q || "").trim().replace(/^@/, "").slice(0, 40);
  if (!query) return res.json({ users: [] });
  const pattern = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const users = await User.find({ _id: { $ne: req.user._id, $nin: req.user.blockedUsers || [] }, blockedUsers: { $ne: req.user._id }, isDeleted: { $ne: true }, $or: [{ username: { $regex: pattern, $options: "i" } }, { displayName: { $regex: pattern, $options: "i" } }] }).select("username displayName avatar privacySettings").limit(20).lean();
  res.json({ users: users.map((user) => publicProfile(user, req.user._id)) });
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
  res.json({ user: { id: peer._id, username: peer.username, displayName: peer.displayName || peer.username, avatar: peer.privacySettings?.avatar === "nobody" ? "" : peer.avatar || "" }, status });
};
exports.registerPushToken = async (req, res) => {
  const token = String(req.body?.token || "").trim();
  const platform = req.body?.platform === "web" ? "web" : "android";
  if (token.length < 40 || token.length > 4096) return res.status(400).json({ error: "That notification token isn't valid." });
  await DeviceToken.findOneAndUpdate({ token }, { userId: req.user._id, platform, sessionId: req.authSession._id }, { upsert: true, new: true, setDefaultsOnInsert: true });
  res.json({ success: true });
};
exports.removePushToken = async (req, res) => {
  const token = String(req.body?.token || "").trim();
  if (token) await DeviceToken.deleteOne({ token, userId: req.user._id });
  res.json({ success: true });
};
exports.toggleBlock = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.userId)) return res.status(404).json({ error: "User not found." });
    const target = await User.findById(req.params.userId).select("_id");
    if (!target) return res.status(404).json({ error: "User not found." });
    if (String(target._id) === String(req.user._id)) return res.status(400).json({ error: "You can't block yourself." });
    const alreadyBlocked = (req.user.blockedUsers || []).some((id) => String(id) === String(target._id));
    req.user.blockedUsers = alreadyBlocked
      ? req.user.blockedUsers.filter((id) => String(id) !== String(target._id))
      : [...(req.user.blockedUsers || []), target._id];
    await req.user.save();
    req.app.get("io")?.to([userRoom(req.user._id), userRoom(target._id)]).emit("directBlockUpdated");
    res.json({ blocked: !alreadyBlocked, user: publicUser(req.user) });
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
    if (notificationSettings && typeof notificationSettings === "object") {
      req.user.notificationSettings = {
        enabled: notificationSettings.enabled !== false,
        direct: notificationSettings.direct !== false,
        rooms: notificationSettings.rooms !== false,
      };
    }
    if (privacySettings && typeof privacySettings === "object") {
      for (const key of ["avatar", "bio"]) if (privacySettings[key] !== undefined && !["everyone", "nobody"].includes(privacySettings[key])) return res.status(400).json({ error: "Invalid privacy setting." });
      req.user.privacySettings = { avatar: privacySettings.avatar || req.user.privacySettings?.avatar || "everyone", bio: privacySettings.bio || req.user.privacySettings?.bio || "everyone" };
    }

    await req.user.save();
    // Let everyone who is online refresh this person's avatar/name straight away.
    req.app.get("io")?.emit("profileUpdated", publicProfile(req.user));
    res.json({ user: publicUser(req.user) });
  } catch { res.status(500).json({ error: "Could not update profile." }); }
};

// Public view of one user (by id): avatar, name, username, bio.
exports.getProfile = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ error: "User not found." });
    const user = await User.findById(req.params.id).select("username displayName bio avatar privacySettings isDeleted");
    if (!user || user.isDeleted) return res.status(404).json({ error: "User not found." });
    res.json({ profile: publicProfile(user, req.user._id) });
  } catch { res.status(500).json({ error: "Could not load profile." }); }
};

exports.getCommonGroups = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ error: "User not found." });
  const Room = require("../models/Room");
  const groups = await Room.find({ isDirect: { $ne: true }, members: { $all: [req.user._id, new mongoose.Types.ObjectId(req.params.id)] }, bannedMembers: { $nin: [req.user._id, new mongoose.Types.ObjectId(req.params.id)] } }).select("roomName displayName icon").sort({ roomName: 1 }).lean();
  res.json({ groups: groups.map((room) => ({ name: room.roomName, displayName: room.displayName || room.roomName, icon: room.icon || "users" })) });
};

// Batch version used to put avatars next to chat messages: ?ids=a,b,c
exports.getProfiles = async (req, res) => {
  try {
    const ids = String(req.query.ids || "").split(",").filter((id) => mongoose.isValidObjectId(id)).slice(0, 100);
    const users = ids.length ? await User.find({ _id: { $in: ids }, isDeleted: { $ne: true } }).select("username displayName bio avatar privacySettings isDeleted") : [];
    res.json({ profiles: users.map((user) => publicProfile(user, req.user._id)) });
  } catch { res.status(500).json({ error: "Could not load profiles." }); }
};
