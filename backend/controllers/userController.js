const User = require("../models/User");
const Session = require("../models/Session");
const bcrypt = require("bcrypt");
const crypto = require("crypto");
const mongoose = require("mongoose");
const AVATARS = require("../config/avatars");
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const hashToken = (token) => crypto.createHash("sha256").update(token).digest("hex");
// Full profile – only ever sent to the account owner.
const publicUser = (user) => ({ id: user._id, username: user.username, email: user.email || "", displayName: user.displayName || user.username, bio: user.bio || "", avatar: user.avatar || "" });
// What *other* people may see: avatar, name, username, bio.
const publicProfile = (user) => ({ id: user._id, username: user.username, displayName: user.displayName || user.username, bio: user.bio || "", avatar: user.avatar || "" });
const createSession = async (user) => {
  const token = crypto.randomBytes(32).toString("hex");
  await Session.create({ tokenHash: hashToken(token), userId: user._id });
  return token;
};
exports.getSessionUser = async (token) => {
  if (!token) return null;
  const session = await Session.findOne({ tokenHash: hashToken(token) }).select("userId");
  return session ? User.findById(session.userId) : null;
};

exports.authenticate = async (req, res, next) => {
  try {
    const token = req.get("authorization")?.replace(/^Bearer\s+/i, "");
    const user = await exports.getSessionUser(token);
    if (!user) return res.status(401).json({ error: "Please sign in again." });
    req.user = user;
    next();
  } catch { res.status(401).json({ error: "Please sign in again." }); }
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

const sendResetCode = async (email, code) => {
  if (!process.env.RESEND_API_KEY || !process.env.RESEND_FROM_EMAIL) {
    console.error("Password email is not configured: add RESEND_API_KEY and RESEND_FROM_EMAIL.");
    return;
  }
  const { Resend } = require("resend");
  const resend = new Resend(process.env.RESEND_API_KEY);
  await resend.emails.send({
    from: process.env.RESEND_FROM_EMAIL,
    to: email,
    subject: "Your Whisper password reset code",
    text: `Your Whisper password reset code is ${code}. It expires in 15 minutes. If you did not request this, you can ignore this email.`,
  });
};

exports.forgotPassword = async (req, res) => {
  const email = String(req.body?.email || "").trim().toLowerCase();
  // Always return the same message so an attacker cannot discover account emails.
  const success = () => res.json({ success: true, message: "If an account uses this email, a reset code has been sent." });
  if (!EMAIL_RE.test(email)) return success();
  try {
    const user = await User.findOne({ email });
    if (!user) return success();
    const requestedAt = user.passwordReset?.requestedAt?.getTime() || 0;
    if (Date.now() - requestedAt < 60_000) return success();
    const code = String(crypto.randomInt(100000, 1_000_000));
    user.passwordReset = {
      codeHash: hashToken(code),
      expiresAt: new Date(Date.now() + 15 * 60 * 1000),
      requestedAt: new Date(),
      attempts: 0,
    };
    await user.save();
    await sendResetCode(user.email, code);
    return success();
  } catch (error) {
    console.error("Password reset email failed:", error.message);
    return success();
  }
};

exports.resetPassword = async (req, res) => {
  try {
    const email = String(req.body?.email || "").trim().toLowerCase();
    const code = String(req.body?.code || "").trim();
    const password = String(req.body?.password || "");
    if (!EMAIL_RE.test(email) || !/^\d{6}$/.test(code) || password.length < 8) {
      return res.status(400).json({ error: "Enter a valid code and a password of at least 8 characters." });
    }
    const user = await User.findOne({ email });
    const reset = user?.passwordReset;
    const valid = reset?.codeHash && reset.expiresAt > new Date() && reset.attempts < 5 && reset.codeHash === hashToken(code);
    if (!valid) {
      if (user && reset) {
        reset.attempts = (reset.attempts || 0) + 1;
        await user.save();
      }
      return res.status(400).json({ error: "That reset code is invalid or expired." });
    }
    user.password = await bcrypt.hash(password, 12);
    user.passwordReset = undefined;
    await Promise.all([user.save(), Session.deleteMany({ userId: user._id })]);
    return res.json({ success: true });
  } catch {
    return res.status(500).json({ error: "Couldn't reset your password. Please try again." });
  }
};

exports.login = async (req, res) => {
  try {
    const username = String(req.body.username ?? req.body.identity ?? "").trim().toLowerCase();
    const { password } = req.body;
    const user = await User.findOne({ username });
    if (!user || !(await bcrypt.compare(password || "", user.password))) return res.status(401).json({ error: "Incorrect username or password." });
    res.json({ token: await createSession(user), user: publicUser(user) });
  } catch { res.status(500).json({ error: "Could not sign in." }); }
};

exports.me = (req, res) => res.json({ user: publicUser(req.user) });
exports.logout = async (req, res) => {
  const token = req.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (token) await Session.deleteOne({ tokenHash: hashToken(token) });
  res.json({ success: true });
};
exports.updateProfile = async (req, res) => {
  try {
    const { username, email, displayName, bio, avatar } = req.body;

    if (typeof username === "string" && username.trim().toLowerCase() !== req.user.username) {
      const nextUsername = username.trim().toLowerCase();
      if (!/^[a-z0-9_]{3,24}$/.test(nextUsername)) return res.status(400).json({ error: "Use 3–24 letters, numbers, or underscores." });
      if (await User.exists({ username: nextUsername })) return res.status(409).json({ error: "That username is already taken." });
      req.user.username = nextUsername;
    }
    if (typeof email === "string" && email.trim().toLowerCase() !== (req.user.email || "")) {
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
    const user = await User.findById(req.params.id).select("username displayName bio avatar");
    if (!user) return res.status(404).json({ error: "User not found." });
    res.json({ profile: publicProfile(user) });
  } catch { res.status(500).json({ error: "Could not load profile." }); }
};

// Batch version used to put avatars next to chat messages: ?ids=a,b,c
exports.getProfiles = async (req, res) => {
  try {
    const ids = String(req.query.ids || "").split(",").filter((id) => mongoose.isValidObjectId(id)).slice(0, 100);
    const users = ids.length ? await User.find({ _id: { $in: ids } }).select("username displayName bio avatar") : [];
    res.json({ profiles: users.map(publicProfile) });
  } catch { res.status(500).json({ error: "Could not load profiles." }); }
};
