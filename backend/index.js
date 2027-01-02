require("dotenv").config();
const express = require("express");
const http = require("http");
const path = require("path");
const socketIo = require("socket.io");
const cors = require("cors");
const userRoutes = require("./routes/userRoutes");
const roomRoutes = require("./routes/roomRoutes");
const messageRoutes = require("./routes/messageRoutes");
const appUpdateRoutes = require("./routes/appUpdateRoutes");
const healthRoutes = require("./routes/healthRoutes");
const errorMiddleware = require("./middlewares/errorMiddleware");
const Message = require("./models/Message");
const Room = require("./models/Room");
const Voice = require("./models/Voice");
const Attachment = require("./models/Attachment");
const DeviceToken = require("./models/DeviceToken");
const User = require("./models/User");
const { getSession } = require("./controllers/userController");
const Session = require("./models/Session");
const { permitsPosting, canSendToRoom, isRoomMember, canReadRoom, requestPending, protectedDestination } = require("./services/roomPermissions");
const { pushNotification, androidMessageData, ANDROID_PUSH_TTL } = require("./services/pushPayload");
const { firebaseMessaging } = require("./config/firebaseAdmin");
const db = require("./config/db");
const activityGate = require("./config/activityGate");
const { retryPendingDeletions } = require("./services/accountDeletion");
const { updateReactions } = require("./services/messageReactions");
const { canSendPush } = require("./services/notificationPolicy");
const { deleteForEveryone } = require("./services/messageDeletion");
const { reportSocketFailure } = require("./services/socketFailure");
const { removeUnreferencedMedia } = require("./services/mediaCleanup");
const { parseMessageCommand, decompressMedia } = require("./services/messageCommandInput");
const { dispatchMessageCommand } = require("./controllers/messageCommandController");
const { chatRoom, userRoom, memberRooms, chatSyncRoom, chatSyncActiveRoom } = require("./config/socketRooms");
const { authenticate } = require("./controllers/userController");
const { synchronize, startSyncHints } = require("./services/chatSync");
const { startRedis, available: redisAvailable } = require("./services/redisRuntime");
const { presence, currentPresence, typing, currentTypists, rateLimiter } = require("./services/redisEphemeral");
const { presencePeers, presenceAudience, readableOnline } = require("./services/presenceAccess");
const { logError } = require("./services/safeLog");
const { markChatRead } = require("./services/chatRead");

const app = express();
const proxyHops = Number(process.env.WHISPER_TRUST_PROXY_HOPS || 0);
if (Number.isSafeInteger(proxyHops) && proxyHops > 0) app.set("trust proxy", proxyHops);
const trustedOrigins = new Set([
  "https://whisperit.vercel.app", "https://localhost", "capacitor://localhost",
  ...(process.env.NODE_ENV === "production" ? [] : [
    "http://localhost:5173", "http://127.0.0.1:5173", "http://localhost:4173", "http://127.0.0.1:4173",
  ]),
  ...(process.env.WHISPER_ALLOWED_ORIGINS || "").split(",").map((origin) => origin.trim()).filter(Boolean),
]);
const allowOrigin = (origin, done) => done(null, Boolean(origin && trustedOrigins.has(origin)));
app.use(cors({ origin: allowOrigin, exposedHeaders: ["Retry-After"] }));
app.use("/api", (req, res, next) => {
  res.set({ "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" });
  if (req.get("Origin") && !trustedOrigins.has(req.get("Origin"))) return res.status(403).json({ error: "Origin not allowed." });
  next();
});
app.use("/health", healthRoutes);
const parseJson = express.json();
app.use((req, res, next) => {
  if (req.method === "POST" && /^\/api\/messages\/command(?:\/media)?\/?$/i.test(req.path)) return next();
  if (/^\/api\/mls\/v1\//i.test(req.path)) return next();
  return parseJson(req, res, next);
});
app.use("/api", (req, res, next) => {
  if ((req.method === "DELETE" && /^\/users\/me\/?$/i.test(req.path)) ||
      (req.method === "POST" && /^\/rooms\/[^/]+\/delete-history\/?$/i.test(req.path))) return next();
  return activityGate.enterHttp(res, next).catch(next);
});
db.once("open", () => {
  const retry = () => retryPendingDeletions().catch((error) => logError("Account cleanup retry failed", error));
  retry();
  setInterval(retry, 60000).unref();
});

if (process.env.WHISPER_DISABLE_DOWNLOADS !== "true") app.use("/downloads", express.static(path.join(__dirname, "releases"), {
  maxAge: "1h",
  setHeaders: (res, filePath) => {
    if (path.extname(filePath).toLowerCase() === ".apk") {
      res.type("application/vnd.android.package-archive");
      res.setHeader("Content-Disposition", `attachment; filename="${path.basename(filePath)}"`);
    }
  },
}));

const server = http.createServer(app);
const io = require("socket.io")(server, {
  maxHttpBufferSize: 4e6,
  cors: {
    origin: allowOrigin,
    methods: ["GET", "POST"],
  },
  allowRequest: (req, done) => done(null, !req.headers.origin || trustedOrigins.has(req.headers.origin)),
});
app.set("io", io);
const onlineUsers = new Map();
const validRoomName = (name) => typeof name === "string" && name.length > 0 && name.length <= 200 && !protectedDestination(name);
const validMessageId = (id) => typeof id === "string" && /^[a-f0-9]{24}$/i.test(id);
const broadcastPresence = async (userId, online, lastSeen) => {
  try {
    const audience = await presenceAudience(userId, await presencePeers(userId));
    if (!redisAvailable() && onlineUsers.has(userId) !== online) return;
    const recipients = online ? audience.online : [...new Set([...audience.lastSeen, ...audience.online])];
    const timestamp = new Set(audience.lastSeen);
    const withTime = recipients.filter((id) => !online && timestamp.has(id));
    const withoutTime = recipients.filter((id) => online || !timestamp.has(id));
    if (withTime.length) io.to(withTime.map(userRoom)).volatile.emit("userPresence", { userId, online, lastSeen });
    if (withoutTime.length) io.to(withoutTime.map(userRoom)).volatile.emit("userPresence", { userId, online });
  } catch (error) { logError("Presence lookup failed", error); }
};

const activePushTokens = async (filter) => {
    const candidates = await DeviceToken.find({ sessionId: { $exists: true, $ne: null }, ...filter })
      .select("token platform sessionId userId notificationCredentialHash");
    if (!candidates.length) return [];
    const active = await Session.find({ _id: { $in: candidates.map((entry) => entry.sessionId) }, revokedAt: null })
      .select("userId").lean();
    const owners = new Map(active.map((session) => [String(session._id), String(session.userId)]));
    return candidates.filter((entry) => owners.get(String(entry.sessionId)) === String(entry.userId));
};

const sendPush = async (room, senderId, message, mlsSessions) => {
  if (!process.env.FIREBASE_SERVICE_ACCOUNT_JSON) return;
  try {
    const kind = room.isDirect ? "direct" : "room";
    const banned = new Set((room.bannedMembers || []).map(String));
    const recipients = room.members.filter((id) => String(id) !== String(senderId) && !banned.has(String(id)));
    if (!recipients.length) return;
    const [users,sender,candidates] = await Promise.all([
      User.find({ _id: { $in: recipients }, isDeleted: { $ne: true },
        ...(room.isDirect && { blockedUsers: { $ne: senderId } }) }).select("notificationSettings mutedRooms"),
      room.isDirect ? User.findById(senderId).select("blockedUsers") : null,
      activePushTokens({ userId: { $in: recipients }, ...(mlsSessions && {platform:"android",sessionId:{$in:mlsSessions}}) }),
    ]);
    const allowed = new Set(users.filter((user) => canSendPush(user, room)).map((user) => String(user._id)));
    const tokens = candidates.filter(entry=>allowed.has(String(entry.userId)));
    if (!tokens.length) return;
    const blocked = new Set((sender?.blockedUsers || []).map(String));
    const expired = [];
    for (let offset = 0; offset < tokens.length; offset += 500) {
      const batch = tokens.slice(offset, offset + 500).filter((entry) => !room.isDirect || !blocked.has(String(entry.userId)));
      if (!batch.length) continue;
      const response = await firebaseMessaging().sendEach(batch.map((entry) => entry.platform === "web" ? {
        token: entry.token, notification: pushNotification(), data: { room: room.roomName, kind },
      } : {
        token: entry.token,
        data: mlsSessions ? {protocol:"mls-v1",kind,room:room.roomName,recipientId:String(entry.userId),
          messageId:String(message._id),timestamp:String(message.timestamp)} : androidMessageData(room, message, entry.userId, entry.notificationCredentialHash),
        android: { priority: "high", ttl: ANDROID_PUSH_TTL },
      }));
      response.responses.forEach((result, index) => {
        if (["messaging/registration-token-not-registered", "messaging/invalid-registration-token"].includes(result.error?.code)) {
          const { token, sessionId, userId } = batch[index];
          expired.push({ token, sessionId, userId });
        }
      });
    }
    if (expired.length) await DeviceToken.deleteMany({ $or: expired });
  } catch (error) { logError("Push notification failed", error); }
};
app.set("sendPush", sendPush);

const sendReadPush = async (userId, room, through) => {
  if (!process.env.FIREBASE_SERVICE_ACCOUNT_JSON || !through) return;
  try {
    const devices = await activePushTokens({ userId, platform: "android" });
    for (let offset = 0; offset < devices.length; offset += 500) {
      await firebaseMessaging().sendEachForMulticast({
        tokens: devices.slice(offset, offset + 500).map((device) => device.token),
        data: { operation: "read", recipientId: String(userId), room, throughId: through.id, throughTimestamp: String(through.timestamp) },
        android: { priority: "normal", ttl: ANDROID_PUSH_TTL },
      });
    }
  } catch (error) { logError("Notification read sync failed", error); }
};
app.set("sendReadPush", sendReadPush);

const notifyPrivateMembers = (room, message, preview, senderId) => {
  if (room.isDirect) return;

  room.members
    .filter((id) => String(id) !== String(senderId))
    .forEach((id) =>
      io.to(userRoom(id)).emit("roomNotification", {
        id: String(message._id),
        messageId: String(message._id),
        room: message.room,
        senderName: message.user,
        roomTitle: room.displayName || room.roomName,
        kind: "room",
        userId: String(message.userId),
        text: preview,
        timestamp: message.timestamp,
      }),
    );
};

app.set("deliverForward", (room, message, senderId) => {
  const preview = message.text || (message.voice?.id ? "🎤 Voice message" : message.attachment?.mimeType?.startsWith("image/") ? "📷 Photo" : `📎 ${message.attachment?.name || "File"}`);
  io.to(memberRooms(room)).except(chatSyncActiveRoom).emit("message", message);
  if (room.isDirect) room.members.filter((id) => String(id) !== String(senderId)).forEach((id) => {
    io.to(userRoom(id)).emit("directNotification", { id: String(message._id), room: room.roomName, title: message.user, text: preview, timestamp: message.timestamp });
  });
  notifyPrivateMembers(room, message, preview, String(senderId));
  sendPush(room, senderId, message);
});

app.use("/api/users", userRoutes);
app.use("/api/rooms", roomRoutes);
app.use("/api/messages", messageRoutes);
app.use("/api/app-update", appUpdateRoutes);
app.post("/api/sync/chat", authenticate, rateLimiter("sync", 120), require("./middlewares/asyncHandler")(synchronize));
db.once("open", () => startSyncHints(db.db, io));

io.use(async (socket, next) => {
  try {
    const result = await getSession(socket.handshake.auth?.token, socket.handshake.headers["user-agent"]);
    if (!result) return next(new Error("Authentication required"));
    socket.data.user = result.user;
    socket.data.sessionId = result.session._id;
    next();
  } catch (error) {
    logError("Socket authentication lookup failed", error);
    next(new Error("Service temporarily unavailable"));
  }
});

io.on("connection", (socket) => {
  const userId = String(socket.data.user._id);
  socket.join(`session:${socket.data.sessionId}`);
  const checkSession = () => Session.exists({ _id: socket.data.sessionId, userId: socket.data.user._id, revokedAt: null });
  let packetCount = 0;
  let packetWindow = 0;
  checkSession().then((active) => { if (!active) { socket.emit("sessionRevoked"); socket.disconnect(true); } }).catch(() => socket.disconnect(true));
  socket.use((packet, next) => {
    const now = Date.now();
    if (now >= packetWindow) { packetWindow = now + 10000; packetCount = 0; }
    if (++packetCount > 150) return next(new Error("Too many requests"));
    checkSession().then((active) => {
      if (active) return next();
      socket.emit("sessionRevoked");
      socket.disconnect(true);
      next(new Error("Authentication required"));
    }).catch((error) => next(error));
  });
  const fail = (message) => socket.emit("appError", { message });
  const fallbackErrors = {
    reactMessage: "Couldn't update your reaction.",
    sendMessage: "Your message couldn't be sent. Please try again.",
    editMessage: "Couldn't edit that message. Please try again.",
    deleteMessage: "Couldn't delete that message. Please try again.",
    sendAttachment: "Couldn't send that file. Please try again.",
    sendVoice: "Couldn't send that voice message. Please try again.",
    joinRoom: "Couldn't open that chat. Please try again.",
  };
  const handle = (event, handler) =>
    socket.on(event, async (...args) => {
      const leave = await activityGate.enter();
      let acknowledged = false;
      const last = args.length - 1;
      if (typeof args[last] === "function") {
        const acknowledge = args[last];
        args[last] = (...reply) => { if (!acknowledged) { acknowledged = true; acknowledge(...reply); } };
      }
      try {
        if ([args[0], args[0]?.message].some(value => protectedDestination(value?.room) ||
            (value?.protocol != null && value.protocol !== "legacy"))) {
          reportSocketFailure(event, args, fallbackErrors, fail);
          return;
        }
        if (!(await User.exists({ _id: socket.data.user._id, isDeleted: { $ne: true } }))) { reportSocketFailure(event, args, fallbackErrors, fail); return; }
        await handler(...args);
      } catch (error) {
        logError(`Socket ${event} failed`, error);
        if (!acknowledged) reportSocketFailure(event, args, fallbackErrors, fail);
      } finally { leave(); }
    });
  socket.join(userRoom(userId));
  if (socket.handshake.auth?.chatSync === 1) {
    socket.join(chatSyncRoom);
    socket.on("chatSyncMode", async (enabled, reply) => {
      if (typeof enabled !== "boolean") return;
      if (enabled) await socket.join(chatSyncActiveRoom);
      else await socket.leave(chatSyncActiveRoom);
      if (typeof reply === "function") reply({ ok: true });
    });
  }
  const firstConnection = !onlineUsers.has(userId);
  onlineUsers.set(userId, (onlineUsers.get(userId) || 0) + 1);
  const connectedPresence = presence(userId, socket.id, true);
  void connectedPresence.then((counts) => {
    if (socket.connected && (counts ? counts[0] === 0 : firstConnection)) broadcastPresence(userId, true);
  });
  const legacyCommand = async (body, bytes, acknowledge) => {
    try {
      if (bytes && (!validRoomName(body.room) ||
        !await Room.exists({ roomName: body.room, members: userId, bannedMembers: { $ne: userId },
          requestStatus: { $nin: ["pending", "declined", "cancelled"] } }))) {
        if (typeof acknowledge === "function") acknowledge({ ok: false, error: "Chat unavailable." });
        else fail("Chat unavailable.");
        return;
      }
      const outcome = await dispatchMessageCommand(app, socket.data.user, await parseMessageCommand(body, bytes));
      if (typeof acknowledge === "function") acknowledge({ ok: true, ...outcome });
    } catch (error) {
      if (!error.status) throw error;
      if (typeof acknowledge === "function") acknowledge({ ok: false, error: error.message });
      else fail(error.message);
    }
  };
  handle("sendMessage", async (data, acknowledge) => {
    if (/^[a-zA-Z0-9-]{1,80}$/.test(data?.message?.clientMessageId || "")) {
      const { clientMessageId, room, text, replyToId } = data.message;
      return legacyCommand({ id: clientMessageId, kind: "text", room, text, replyToId }, undefined, acknowledge);
    }
    const reply = typeof acknowledge === "function" ? acknowledge : () => {};
    const reject = (message) => { reply({ ok: false, error: message }); if (typeof acknowledge !== "function") fail(message); };
    if (!validRoomName(data?.message?.room)) return reject("Chat unavailable.");
    const text = String(data?.message?.text ?? "").trim();
    if (!text) return reject("Enter a message first.");
    if (text.length > 2000) return reject("Messages can be at most 2000 characters.");
    const room = await Room.findOne({ roomName: data.message.room });
    if (!room || !room.members.some((id) => String(id) === userId) || (room.bannedMembers || []).some((id) => String(id) === userId)) return reject("You don't have access to that chat.");
    if (!canSendToRoom(room, userId)) return reject("You cannot send messages in this group.");
    if (requestPending(room)) return reject("The message request must be accepted first.");
    if (room.isDirect) {
      const peerId = room.members.find((id) => String(id) !== userId);
      const [peer, sender] = await Promise.all([
        peerId ? User.findById(peerId).select("blockedUsers isDeleted") : null,
        User.findById(userId).select("blockedUsers"),
      ]);
      if (!peer || peer.isDeleted) return reject("This account has been deleted.");
      if ((sender?.blockedUsers || []).some((id) => String(id) === String(peerId))) return reject("You blocked this user. Unblock them to send messages.");
      if ((peer?.blockedUsers || []).some((id) => String(id) === userId)) return reject("This user blocked you. You can't send messages.");
    }
    const recipients = room.isDirect ? room.members.filter((id) => String(id) !== userId) : [];
    let replyTo;
    if (validMessageId(data.message.replyToId)) {
      const viewer = await User.findById(userId).select("hiddenMessages clearedRooms privacySettings.readReceipts").lean();
      const clearedAt = viewer?.clearedRooms?.find((entry) => entry.room === room.roomName)?.clearedAt;
      const original = viewer && await Message.findOne({ _id: { $eq: data.message.replyToId, $nin: viewer.hiddenMessages || [] },
        room: room.roomName, ...(clearedAt && { timestamp: { $gt: clearedAt } }) }).select("user text voice attachment deleted");
      if (original) replyTo = { id: original._id, user: original.deleted ? "" : original.user, text: (original.deleted ? "Message deleted" : (original.text || (original.attachment?.id ? (original.attachment.mimeType?.startsWith("image/") ? "Photo" : original.attachment.name || "File") : original.voice?.id ? "Voice message" : "Message"))).slice(0, 220) };
    }
    const newMessage = new Message({
      user: socket.data.user.username,
      userId: socket.data.user._id,
      text,
      timestamp: new Date(),
      room: data.message.room,
      replyTo,
      deliveredTo: [],
      readBy: [socket.data.user._id],
    });

    await newMessage.save();
    reply({ ok: true, message: newMessage });

    io.to(memberRooms(room)).except(chatSyncActiveRoom).emit("message", newMessage);
    recipients.forEach((id) => {
      io.to(userRoom(id)).emit("directNotification", {
        id: String(newMessage._id), room: newMessage.room, title: newMessage.user,
        text: newMessage.text, timestamp: newMessage.timestamp,
      });
    });

    notifyPrivateMembers(room, newMessage, newMessage.text, userId);
    sendPush(room, userId, newMessage);
  });

  const directBlockMessage = async (room) => {
    if (!room.isDirect) return null;
    const peerId = room.members.find((id) => String(id) !== userId);
    const [peer, sender] = await Promise.all([User.findById(peerId).select("blockedUsers isDeleted"), User.findById(userId).select("blockedUsers")]);
    if (!peer || peer.isDeleted) return "This account has been deleted.";
    if ((sender?.blockedUsers || []).some((id) => String(id) === String(peerId))) return "You blocked this user. Unblock them to send messages.";
    if ((peer.blockedUsers || []).some((id) => String(id) === userId)) return "This user blocked you. You can't send messages.";
    return null;
  };

  handle("reactMessage", async ({ messageId, emoji, action }, ack) => {
    const reject = (error = fallbackErrors.reactMessage) => typeof ack === "function" ? ack({ ok: false, error }) : fail(error);
    if (!validMessageId(messageId)) return reject();
    const reaction = String(emoji || "").trim();
    if (!reaction || reaction.length > 64 || (action !== undefined && !["add", "remove"].includes(action))) return reject();
    let message = await Message.findById(messageId).lean();
    if (!message || message.deleted || message.system) return reject();
    const room = await Room.findOne({ roomName: message.room });
    if (!canReadRoom(room, userId) || require("./mls/policy").requiresEncryption(room)) return reject();
    const blockMessage = await directBlockMessage(room);
    if (blockMessage) return reject(blockMessage);
    for (let attempt = 0; attempt < 8; attempt++) {
      const version = message.__v === undefined ? { $exists: false } : message.__v;
      const updated = await Message.findOneAndUpdate(
        { _id: message._id, deleted: { $ne: true }, __v: version },
        { $set: { reactions: updateReactions(message.reactions || [], socket.data.user._id, reaction, action) }, $inc: { __v: 1 } },
        { returnDocument: "after" },
      );
      if (updated) {
        io.to(memberRooms(room)).except(chatSyncActiveRoom).emit("messageUpdated", updated);
        if (typeof ack === "function") ack({ ok: true, version: updated.__v });
        return;
      }
      message = await Message.findById(messageId).lean();
      if (!message || message.deleted) return reject();
    }
    reject("Couldn't update your reaction. Please try again.");
  });

  handle("sendVoice", async (data, acknowledge) => {
    if (/^[a-zA-Z0-9-]{1,80}$/.test(data?.clientMessageId || "")) {
      const { clientMessageId, room, mimeType, duration, encoding, audio } = data;
      return legacyCommand({ id: clientMessageId, kind: "voice", room, mimeType, duration, encoding }, audio, acknowledge);
    }
    const reply = typeof acknowledge === "function" ? acknowledge : () => {};
    const reject = (message) => { reply({ ok: false, error: message }); if (typeof acknowledge !== "function") fail(message); };
    const MAX_SECONDS = 125;
    const MAX_BYTES = 3 * 1024 * 1024;
    const incomingAudio = data?.audio;
    const encoding = data?.encoding;
    const mimeType = String(data?.mimeType || "audio/webm").split(";")[0].slice(0, 50);
    const duration = Math.round(Number(data?.duration) || 0);
    if (!Buffer.isBuffer(incomingAudio) || !incomingAudio.length || ![undefined, "gzip"].includes(encoding)) return reject("That voice message was empty.");
    if (!validRoomName(data?.room)) return reject("Chat unavailable.");
    const room = await Room.findOne({ roomName: data.room });
    if (!canReadRoom(room, userId)) return reject("You don't have access to that chat.");
    if (!canSendToRoom(room, userId)) return reject("You cannot send messages in this group.");
    const blocked = await directBlockMessage(room);
    if (blocked) return reject(blocked);
    let audio = incomingAudio;
    if (incomingAudio.length > MAX_BYTES) return reject("Voice uploads can be at most 3 MB.");
    if (encoding === "gzip") {
      if (incomingAudio.length >= MAX_BYTES) return reject("Compressed voice upload must be under 3 MB.");
      try { audio = await decompressMedia(incomingAudio); }
      catch (error) { return reject(error.message); }
    }
    if (!audio.length || audio.length > 15 * 1024 * 1024 || duration > MAX_SECONDS) return reject("Voice messages can be at most 2 minutes long.");
    if (!mimeType.startsWith("audio/") && !mimeType.startsWith("video/")) return reject("That voice message isn't valid.");
    const recipients = room.isDirect ? room.members.filter((id) => String(id) !== userId) : [];
    const voice = await Voice.create({ room: data.room, userId: socket.data.user._id, data: audio, mimeType, size: audio.length });
    const newMessage = new Message({
      user: socket.data.user.username,
      userId: socket.data.user._id,
      text: "",
      voice: { id: voice._id, duration: Math.max(1, duration), mimeType },
      timestamp: new Date(),
      room: data.room,
      deliveredTo: [],
      readBy: [socket.data.user._id],
    });
    try { await newMessage.save(); }
    catch (error) { await removeUnreferencedMedia(Message, Voice, "voice.id", voice._id); throw error; }
    reply({ ok: true, message: newMessage.toObject() });
    io.to(memberRooms(room)).except(chatSyncActiveRoom).emit("message", newMessage);
    recipients.forEach((id) => {
      io.to(userRoom(id)).emit("directNotification", {
        id: String(newMessage._id), room: newMessage.room, title: newMessage.user,
        text: "🎤 Voice message", timestamp: newMessage.timestamp,
      });
    });

    notifyPrivateMembers(room, newMessage, "🎤 Voice message", userId);
    sendPush(room, userId, newMessage);
  });

  handle("sendAttachment", async (data, acknowledge) => {
    if (/^[a-zA-Z0-9-]{1,80}$/.test(data?.clientMessageId || "")) {
      const { clientMessageId, room, mimeType, name, caption, mediaGroupId, encoding, file } = data;
      return legacyCommand({ id: clientMessageId, kind: "attachment", room, mimeType, name, text: caption, mediaGroupId, encoding }, file, acknowledge);
    }
    const reply = typeof acknowledge === "function" ? acknowledge : () => {};
    const reject = (message) => { reply({ ok: false, error: message }); if (typeof acknowledge !== "function") fail(message); };
    const MAX_BYTES = 3 * 1024 * 1024;
    const MAX_ORIGINAL_BYTES = 15 * 1024 * 1024;
    const incomingFile = data?.file;
    const name = String(data?.name || "file").replace(/[\\/\r\n]/g, "_").slice(0, 120);
    const mimeType = String(data?.mimeType || "").toLowerCase().split(";")[0].slice(0, 100);
    const encoding = data?.encoding;
    if (data?.caption != null && typeof data.caption !== "string") return reject("Enter a valid caption.");
    const caption = (data?.caption || "").trim();
    if (caption.length > 2000) return reject("Captions can be at most 2000 characters.");
    const allowed = new Set(["image/jpeg", "image/png", "image/webp", "image/gif", "application/pdf", "text/plain"]);
    if (!Buffer.isBuffer(incomingFile) || !incomingFile.length || !allowed.has(mimeType) || ![undefined, "gzip"].includes(encoding)) return reject("Send a supported image, PDF, or text file.");
    if (!validRoomName(data?.room)) return reject("Chat unavailable.");
    const room = await Room.findOne({ roomName: data.room });
    if (!canReadRoom(room, userId)) return reject("You don't have access to that chat.");
    if (!canSendToRoom(room, userId)) return reject("You cannot send messages in this group.");
    const blocked = await directBlockMessage(room);
    if (blocked) return reject(blocked);
    let file = incomingFile;
    if (encoding === "gzip") {
      if (incomingFile.length >= MAX_BYTES) return reject("Compressed upload must be under 3 MB.");
      try { file = await decompressMedia(incomingFile); }
      catch (error) { return reject(error.message); }
      if (!file.length || file.length > MAX_ORIGINAL_BYTES) return reject("Files can be up to 15 MB before compression.");
    } else if (file.length >= MAX_BYTES) return reject("Files must be under 3 MB after compression.");
    const mediaGroupId = typeof data?.mediaGroupId === "string" && /^[a-zA-Z0-9-]{1,80}$/.test(data.mediaGroupId) ? data.mediaGroupId : undefined;
    const recipients = room.isDirect ? room.members.filter((id) => String(id) !== userId) : [];
    const attachment = await Attachment.create({ room: room.roomName, userId: socket.data.user._id, data: file, name, mimeType, size: file.length });
    let newMessage;
    try { newMessage = await Message.create({ user: socket.data.user.username, userId: socket.data.user._id, mediaGroupId, text: caption, attachment: { id: attachment._id, name, mimeType, size: file.length }, timestamp: new Date(), room: room.roomName, deliveredTo: [], readBy: [socket.data.user._id] }); }
    catch (error) {
      await removeUnreferencedMedia(Message, Attachment, "attachment.id", attachment._id);
      throw error;
    }
    reply({ ok: true, message: newMessage });
    io.to(memberRooms(room)).except(chatSyncActiveRoom).emit("message", newMessage);
    recipients.forEach((id) => {
      io.to(userRoom(id)).emit("directNotification", { id: String(newMessage._id), room: newMessage.room, title: newMessage.user, text: caption || (mimeType.startsWith("image/") ? "📷 Photo" : `📎 ${name}`), timestamp: newMessage.timestamp });
    });
    notifyPrivateMembers(room, newMessage, caption || (mimeType.startsWith("image/") ? "📷 Photo" : `📎 ${name}`), userId);
    sendPush(room, userId, newMessage);
  });

  handle("messageReceived", async ({ messageId, messageIds, room: roomName } = {}) => {
    const batch = Array.isArray(messageIds);
    const ids = batch ? messageIds : [messageId];
    if (!ids.length || ids.length > 50 || ids.some((id) => typeof id !== "string" || !/^[a-f0-9]{24}$/i.test(id))) return;
    if (batch && typeof roomName !== "string") return;
    const recipient = socket.data.user._id;
    const candidates = await Message.find({
      _id: { $in: ids },
      ...(batch && { room: roomName }),
      userId: { $exists: true, $nin: [recipient, null] },
      deleted: { $ne: true },
      deliveredTo: { $ne: recipient },
    }).select("room userId").lean();
    if (!candidates.length) return;
    const room = await Room.findOne({ roomName: candidates[0].room, isDirect: true, members: recipient, bannedMembers: { $ne: recipient }, requestStatus: { $nin: ["pending", "declined", "cancelled"] } }).select("_id").lean();
    if (!room) return;
    const updated = await Message.updateMany({
      _id: { $in: candidates.map((message) => message._id) }, deleted: { $ne: true }, deliveredTo: { $ne: recipient },
    }, { $addToSet: { deliveredTo: recipient } });
    if (!updated.modifiedCount) return;
    for (const message of candidates) io.to(userRoom(message.userId)).except(chatSyncActiveRoom).emit("messageDelivered", {
      messageId: String(message._id), recipientId: userId, room: message.room,
    });
  });

  handle("markRead", async ({ room: roomName, messageId } = {}, acknowledge) => {
    const reply = typeof acknowledge === "function" ? acknowledge : () => {};
    if (typeof roomName !== "string") return reply({ ok: false });
    const user = await User.findById(socket.data.user._id).select("hiddenMessages clearedRooms privacySettings.readReceipts").lean();
    if (!user) return reply({ ok: false });
    try {
      const { read, through } = await markChatRead(user, roomName, messageId, io);
      if (read) void sendReadPush(user._id, roomName, through);
      reply({ ok: true, through });
    } catch (error) {
      if (error.status) return reply({ ok: false, status: error.status });
      throw error;
    }
  });

  handle("getPresence", async (ids, done) => {
    if (!Array.isArray(ids) || typeof done !== "function") return;
    const requested = [...new Set(ids.slice(0, 1000).filter((id) => typeof id === "string" && /^[\da-f]{24}$/i.test(id)))];
    const accounts = await readableOnline(userId, await presencePeers(userId, requested));
    const shared = await currentPresence(accounts);
    done(Object.fromEntries(accounts.map((id, index) => [id, onlineUsers.has(id) || Boolean(shared?.[index]?.[1])])));
  });

  handle("editMessage", async ({ messageId, text }) => {
    if (!validMessageId(messageId) || typeof text !== "string") return;
    const message = await Message.findById(messageId);
    if (!message || message.deleted || message.system || (message.userId && String(message.userId) !== String(socket.data.user._id)) || (!message.userId && message.user !== socket.data.user.username)) return;
    const room = await Room.findOne({ roomName: message.room });
    if (!room || !room.members.some((id) => String(id) === userId) || (room.bannedMembers || []).some((id) => String(id) === userId) || requestPending(room)) return;
    if (!canSendToRoom(room, userId)) return fail("You cannot send messages in this group.");
    const blockMessage = await directBlockMessage(room);
    if (blockMessage) return fail(blockMessage);
    if (message.voice?.id) return fail("Voice messages can't be edited.");
    const nextText = text?.trim();
    if (!nextText || nextText.length > 2000) return fail("Messages must be between 1 and 2000 characters.");
    message.text = nextText;
    message.edited = true;
    message.increment();
    await message.save();
    io.to(memberRooms(room)).except(chatSyncActiveRoom).emit("messageUpdated", message);
  });

  handle("deleteMessage", async ({ messageId }, acknowledge) => {
    const reply = typeof acknowledge === "function" ? acknowledge : () => {};
    if (!validMessageId(messageId)) return reply({ ok: false, error: "Message unavailable." });
    try {
      const { message, room } = await deleteForEveryone(messageId, userId, socket.data.user.username);
      io.to(memberRooms(room)).except(chatSyncActiveRoom).emit("messageDeleted", message);
      reply({ ok: true });
    } catch (error) {
      if (!error.expected) logError("Message deletion failed", error);
      const text = error.expected ? error.message : "Couldn't delete that message. Please try again.";
      reply({ ok: false, error: text });
      if (typeof acknowledge !== "function") fail(text);
    }
  });

  handle("joinRoom", async (room, acknowledge) => {
    const reply = typeof acknowledge === "function" ? acknowledge : () => {};
    if (typeof room !== "string" || room.length > 128) return reply({ ok: false });
    const requested = await Room.findOne({ roomName: room });
    if (!canReadRoom(requested, userId)) return reply({ ok: false });
    await socket.join(chatRoom(room));
    reply({ ok: true });
    const indicators = await currentTypists(room);
    if (!socket.rooms.has(chatRoom(room))) return;
    const candidates = (indicators || []).flatMap((value) => {
      try {
        const indicator = JSON.parse(value);
        return indicator.source !== socket.id && isRoomMember(requested, indicator.userId) ? [indicator] : [];
      } catch { return []; }
    });
    if (!candidates.length) return;
    const allowed = await User.find({ _id: { $in: candidates.map((entry) => entry.userId) },
      isDeleted: { $ne: true }, "privacySettings.typing": { $ne: false } }).select("_id").lean();
    const ids = new Set(allowed.map((entry) => String(entry._id)));
    if (!socket.rooms.has(chatRoom(room))) return;
    for (const indicator of candidates) {
      if (ids.has(String(indicator.userId))) socket.volatile.emit("typing", { ...indicator, active: true });
    }
  });

  let typingSequence = 0;
  let lastTypingAt = 0;
  socket.on("typing", async (data) => {
    const roomName = data?.room;
    if (typeof roomName !== "string" || roomName.length > 200 || typeof data.active !== "boolean" || !socket.rooms.has(chatRoom(roomName))) return;
    if (data.active && Date.now() - lastTypingAt < 1200) return;
    if (data.active) lastTypingAt = Date.now();
    else lastTypingAt = 0;
    const sequence = ++typingSequence;
    try {
      const room = await Room.findOne({ roomName });
      if (!room || !room.members.some((id) => String(id) === userId) || (room.bannedMembers || []).some((id) => String(id) === userId) || requestPending(room) || protectedDestination(roomName) || !permitsPosting(room, userId) || await directBlockMessage(room)) return;
      if (sequence !== typingSequence || !socket.connected || !socket.rooms.has(chatRoom(roomName))) return;
      if (data.active && !(await User.exists({ _id: userId, isDeleted: { $ne: true }, "privacySettings.typing": { $ne: false } }))) return;
      if (sequence !== typingSequence || !socket.connected || !socket.rooms.has(chatRoom(roomName))) return;
      const indicator = { room: roomName, userId, username: socket.data.user.username, source: socket.id };
      await typing(roomName, indicator, data.active);
      if (sequence === typingSequence && socket.connected && socket.rooms.has(chatRoom(roomName))) {
        const targets = process.env.SOCKET_IO_REDIS_ADAPTER === "true" ? memberRooms(room) : chatRoom(roomName);
        socket.to(targets).volatile.emit("typing", { ...indicator, active: data.active });
      }
    } catch (error) {
      logError("Typing status failed", error);
    }
  });

  socket.on("leaveRoom", (room) => {
    socket.leave(chatRoom(room));
  });

  socket.on("disconnect", async () => {
    const count = (onlineUsers.get(userId) || 1) - 1;
    if (count > 0) onlineUsers.set(userId, count);
    else onlineUsers.delete(userId);
    await connectedPresence;
    const shared = await presence(userId, socket.id, false);
    if (!onlineUsers.has(userId) && (!shared || shared[1] === 0)) {
      const lastSeen = new Date();
      User.updateOne({ _id: socket.data.user._id }, { lastSeen }).catch((error) => logError("lastSeen update failed", error));
      broadcastPresence(userId, false, lastSeen);
    }
  });


  socket.on("error", (error) => {
    logError("Socket event rejected", error);
  });
});

const mlsRouter = express.Router();
app.use("/api/mls/v1", mlsRouter);
app.use("/api", (req, res) => res.status(404).json({ error: "That endpoint doesn't exist." }));
app.use(errorMiddleware);

const PORT = process.env.PORT || 5000;
async function startMessaging() {
  if (db.readyState !== 1) await require("node:events").once(db, "open");
  const mode = await require("./mls/policy").initialize(db);
  if (mode === "required") {
    const { mountMls } = await import("./mls/relay.mjs");
    await mountMls({ db, io, router: mlsRouter, sendPush });
  }
  return startRedis(io);
}
startMessaging().then((stopRedis) => {
  const heartbeat = setInterval(() => {
    if (!redisAvailable()) return;
    for (const socket of io.of("/").sockets.values()) {
      void presence(socket.data.user._id, socket.id, true);
    }
  }, 15000).unref();
  server.once("close", () => { clearInterval(heartbeat); stopRedis?.(); });
  server.listen(PORT, () => console.log(`Server is running on port ${PORT}`));
}).catch(error => { logError("Messaging startup failed", error); process.exit(1); });
