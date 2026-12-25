// index.js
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
const { canSendToRoom } = require("./services/roomPermissions");
const { pushNotification } = require("./services/pushPayload");
const { firebaseMessaging } = require("./config/firebaseAdmin");
const db = require("./config/db");
const activityGate = require("./config/activityGate");
const { retryPendingDeletions } = require("./services/accountDeletion");
const { updateReactions } = require("./services/messageReactions");
const { canSendPush } = require("./services/notificationPolicy");
const { deleteForEveryone } = require("./services/messageDeletion");
const { reportSocketFailure } = require("./services/socketFailure");
const { removeUnreferencedMedia } = require("./services/mediaCleanup");
const { matchesTextRetry } = require("./services/messageRetry");
const { chatRoom, userRoom } = require("./config/socketRooms");

const app = express();
app.use(cors());
app.use("/health", healthRoutes);
app.use(express.json());
// A cleanup waits for already-running API work and prevents new work from
// racing it. The delete endpoint acquires the exclusive side itself.
app.use("/api", async (req, res, next) => {
  if ((req.method === "DELETE" && req.path === "/users/me") || (req.method === "POST" && /^\/rooms\/[^/]+\/delete-history\/?$/i.test(req.path))) return next();
  const leave = await activityGate.enter();
  res.once("finish", leave);
  res.once("close", leave);
  next();
});
db.once("open", () => {
  const retry = () => retryPendingDeletions().catch((error) => console.error("Account cleanup retry failed:", error.message));
  retry();
  setInterval(retry, 60000).unref();
});

// Versioned signed APKs placed in backend/releases are served directly by the
// existing Render service. Keep old filenames available so installs in progress
// never break when the next release is deployed.
app.use("/downloads", express.static(path.join(__dirname, "releases"), {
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
  maxHttpBufferSize: 4e6, // voice messages (max ~2 min) travel over the socket
  cors: {
    origin: "*",
    methods: ["GET", "POST"],
    allowedHeaders: ["my-custom-header"],
    credentials: true,
  },
});
app.set("io", io); // lets controllers broadcast (e.g. profile updates)
const onlineUsers = new Map();
const requestPending = (room) => room?.isDirect && room.requestStatus && room.requestStatus !== "accepted";
const broadcastPresence = (userId, online, lastSeen) => io.emit("userPresence", { userId: String(userId), online, lastSeen });

// Push payloads intentionally never contain message text. Notification content
// stays private on a locked screen and the app loads the message after auth.
const sendPush = async (room, senderId) => {
  if (!process.env.FIREBASE_SERVICE_ACCOUNT_JSON) return;
  try {
    const kind = room.isDirect ? "direct" : "room";
    const recipients = room.members.filter((id) => String(id) !== String(senderId));
    const users = await User.find({ _id: { $in: recipients } }).select("notificationSettings mutedRooms");
    const allowed = new Set(users.filter((user) => canSendPush(user, room)).map((user) => String(user._id)));
    const candidates = await DeviceToken.find({ userId: { $in: [...allowed] }, sessionId: { $exists: true, $ne: null } }).select("token platform sessionId userId");
    const activeSessions = await Session.find({ _id: { $in: candidates.map((entry) => entry.sessionId) }, revokedAt: null }).select("userId").lean();
    const activeOwners = new Map(activeSessions.map((session) => [String(session._id), String(session.userId)]));
    const tokens = candidates.filter((entry) => activeOwners.get(String(entry.sessionId)) === String(entry.userId));
    if (!tokens.length) return;
    const sender = room.isDirect ? await User.findById(senderId).select("displayName username") : null;
    const expired = [];
    for (const platform of ["android", "web"]) {
      const matching = tokens.filter((entry) => (entry.platform || "android") === platform);
      for (let offset = 0; offset < matching.length; offset += 500) {
        const batch = matching.slice(offset, offset + 500);
        const response = await firebaseMessaging().sendEachForMulticast({
          tokens: batch.map((entry) => entry.token),
          ...(platform === "web" && { notification: pushNotification(room, sender, platform) }),
          data: {
            room: room.roomName,
            kind,
            ...(platform === "android" && {
              title: pushNotification(room, sender, platform).title,
              body: "New message",
            }),
          },
          android: { priority: "high", notification: { channelId: "messages", sound: "default" } },
        });
        expired.push(...response.responses.flatMap((result, index) => ["messaging/registration-token-not-registered", "messaging/invalid-registration-token"].includes(result.error?.code) ? [batch[index].token] : []));
      }
    }
    if (expired.length) await DeviceToken.deleteMany({ token: { $in: expired } });
  } catch (error) { console.error("Push notification failed:", error.message); }
};
app.set("sendPush", sendPush);

// Notifies every other member of a private room (they are not joined to its socket room).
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
  io.to(chatRoom(room.roomName)).emit("message", message);
  if (room.isDirect) room.members.filter((id) => String(id) !== String(senderId)).forEach((id) => {
    io.to(userRoom(id)).emit("message", message);
    io.to(userRoom(id)).emit("directNotification", { id: String(message._id), room: room.roomName, title: message.user, text: preview, timestamp: message.timestamp });
  });
  notifyPrivateMembers(room, message, preview, String(senderId));
  sendPush(room, senderId);
});

// Routes
app.use("/api/users", userRoutes);
app.use("/api/rooms", roomRoutes);
app.use("/api/messages", messageRoutes);
app.use("/api/app-update", appUpdateRoutes);

io.use(async (socket, next) => {
  try {
    const result = await getSession(socket.handshake.auth?.token, socket.handshake.headers["user-agent"]);
    if (!result) return next(new Error("Authentication required"));
    socket.data.user = result.user;
    socket.data.sessionId = result.session._id;
    next();
  } catch (error) {
    console.error("Socket authentication lookup failed:", error.message);
    next(new Error("Service temporarily unavailable"));
  }
});

// Socket.io events
io.on("connection", (socket) => {
  const userId = String(socket.data.user._id);
  socket.join(`session:${socket.data.sessionId}`);
  const checkSession = () => Session.exists({ _id: socket.data.sessionId, userId: socket.data.user._id, revokedAt: null });
  checkSession().then((active) => { if (!active) { socket.emit("sessionRevoked"); socket.disconnect(true); } }).catch(() => socket.disconnect(true));
  socket.use((packet, next) => {
    checkSession().then((active) => {
      if (active) return next();
      socket.emit("sessionRevoked");
      socket.disconnect(true);
      next(new Error("Authentication required"));
    }).catch((error) => next(error));
  });
  const fail = (message) => socket.emit("appError", { message });
  // Registers a socket handler; if it throws, the user gets a visible error instead of silence.
  const fallbackErrors = {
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
        if (!(await User.exists({ _id: socket.data.user._id, isDeleted: { $ne: true } }))) { reportSocketFailure(event, args, fallbackErrors, fail); return; }
        await handler(...args);
      } catch (error) {
        console.error(`Socket "${event}" failed:`, error);
        if (!acknowledged) reportSocketFailure(event, args, fallbackErrors, fail);
      } finally { leave(); }
    });
  socket.join(userRoom(userId));
  const firstConnection = !onlineUsers.has(userId);
  onlineUsers.set(userId, (onlineUsers.get(userId) || 0) + 1);
  if (firstConnection) broadcastPresence(userId, true);
  socket.emit("presenceSnapshot", [...onlineUsers.keys()]);
  handle("sendMessage", async (data, acknowledge) => {
    const reply = typeof acknowledge === "function" ? acknowledge : () => {};
    const reject = (message) => { reply({ ok: false, error: message }); if (typeof acknowledge !== "function") fail(message); };
    const text = String(data?.message?.text ?? "").trim();
    if (!text) return reject("Enter a message first.");
    if (text.length > 2000) return reject("Messages can be at most 2000 characters.");
    const clientMessageId = typeof data?.message?.clientMessageId === "string" && /^[a-zA-Z0-9-]{1,80}$/.test(data.message.clientMessageId) ? data.message.clientMessageId : undefined;
    const [room, existing] = await Promise.all([
      Room.findOne({ roomName: data.message.room }),
      clientMessageId ? Message.findOne({ userId: socket.data.user._id, clientMessageId }) : null,
    ]);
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
    if (existing) return matchesTextRetry(existing, room.roomName, text) ? reply({ ok: true, message: existing }) : reject("This message request conflicts with another message.");
    const recipients = room.isDirect ? room.members.filter((id) => String(id) !== userId) : [];
    let replyTo;
    if (data.message.replyToId) {
      const original = await Message.findOne({ _id: data.message.replyToId, room: room.roomName }).select("user text voice attachment deleted");
      if (original) replyTo = { id: original._id, user: original.deleted ? "" : original.user, text: (original.deleted ? "Message deleted" : (original.text || (original.attachment?.id ? (original.attachment.mimeType?.startsWith("image/") ? "Photo" : original.attachment.name || "File") : original.voice?.id ? "Voice message" : "Message"))).slice(0, 220) };
    }
    const newMessage = new Message({
      user: socket.data.user.username,
      userId: socket.data.user._id,
      clientMessageId,
      text,
      timestamp: new Date(),
      room: data.message.room,
      replyTo,
      // A message is only "delivered" after the recipient's client confirms it.
      deliveredTo: [],
      readBy: [socket.data.user._id],
    });

    try { await newMessage.save(); }
    catch (error) {
      if (error.code === 11000 && clientMessageId) {
        const existing = await Message.findOne({ userId: socket.data.user._id, clientMessageId });
        if (existing) return matchesTextRetry(existing, room.roomName, text) ? reply({ ok: true, message: existing }) : reject("This message request conflicts with another message.");
      }
      throw error;
    }
    reply({ ok: true, message: newMessage });

    // Room delivery is instant for the open conversation; user rooms ensure DMs
    // arrive even when the recipient is looking elsewhere.
    io.to(chatRoom(data.message.room)).emit("message", newMessage);
    recipients.forEach((id) => {
      io.to(userRoom(id)).emit("message", newMessage);
      io.to(userRoom(id)).emit("directNotification", {
        id: String(newMessage._id), room: newMessage.room, title: newMessage.user,
        text: newMessage.text, timestamp: newMessage.timestamp,
      });
    });

    // Private rooms: notify members who are not looking at this room.
    notifyPrivateMembers(room, newMessage, newMessage.text, userId);
    sendPush(room, userId);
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

  handle("reactMessage", async ({ messageId, emoji, action }) => {
    const reaction = String(emoji || "").trim();
    if (!reaction || reaction.length > 64) return;
    let message = await Message.findById(messageId).lean();
    if (!message || message.deleted || message.system) return;
    const room = await Room.findOne({ roomName: message.room });
    if (!room?.members.some((id) => String(id) === userId)) return;
    const blockMessage = await directBlockMessage(room);
    if (blockMessage) return fail(blockMessage);
    // Compare the version on update so simultaneous reactions do not overwrite
    // one another. Retry using the latest state if another update won the race.
    for (let attempt = 0; attempt < 8; attempt++) {
      const version = message.__v === undefined ? { $exists: false } : message.__v;
      const updated = await Message.findOneAndUpdate(
        { _id: message._id, deleted: { $ne: true }, __v: version },
        { $set: { reactions: updateReactions(message.reactions || [], socket.data.user._id, reaction, action) }, $inc: { __v: 1 } },
        { new: true },
      );
      if (updated) {
        io.to(chatRoom(updated.room)).emit("messageUpdated", updated);
        return;
      }
      message = await Message.findById(messageId).lean();
      if (!message || message.deleted) return;
    }
    fail("Couldn't update your reaction. Please try again.");
  });

  handle("sendVoice", async (data, acknowledge) => {
    const reply = typeof acknowledge === "function" ? acknowledge : () => {};
    const reject = (message) => { reply({ ok: false, error: message }); if (typeof acknowledge !== "function") fail(message); };
    const MAX_SECONDS = 125;
    const MAX_BYTES = 3 * 1024 * 1024;
    const audio = data?.audio;
    const mimeType = String(data?.mimeType || "audio/webm").split(";")[0].slice(0, 50);
    const duration = Math.round(Number(data?.duration) || 0);
    if (!Buffer.isBuffer(audio) || !audio.length) return reject("That voice message was empty.");
    if (audio.length > MAX_BYTES || duration > MAX_SECONDS) return reject("Voice messages can be at most 2 minutes long.");
    if (!mimeType.startsWith("audio/") && !mimeType.startsWith("video/")) return reject("That voice message isn't valid.");
    const room = await Room.findOne({ roomName: data.room });
    if (!room || !room.members.some((id) => String(id) === userId) || (room.bannedMembers || []).some((id) => String(id) === userId)) return reject("You don't have access to that chat.");
    if (!canSendToRoom(room, userId)) return reject("You cannot send messages in this group.");
    if (requestPending(room)) return reject("The message request must be accepted first.");
    if (room.isDirect) {
      const peerId = room.members.find((id) => String(id) !== userId);
      const [peer, sender] = await Promise.all([User.findById(peerId).select("blockedUsers isDeleted"), User.findById(userId).select("blockedUsers")]);
      if (!peer || peer.isDeleted) return reject("This account has been deleted.");
      if ((sender?.blockedUsers || []).some((id) => String(id) === String(peerId))) return reject("You blocked this user. Unblock them to send messages.");
      if ((peer.blockedUsers || []).some((id) => String(id) === userId)) return reject("This user blocked you. You can't send messages.");
    }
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
    reply({ ok: true });
    io.to(chatRoom(data.room)).emit("message", newMessage);
    recipients.forEach((id) => {
      io.to(userRoom(id)).emit("message", newMessage);
      io.to(userRoom(id)).emit("directNotification", {
        id: String(newMessage._id), room: newMessage.room, title: newMessage.user,
        text: "🎤 Voice message", timestamp: newMessage.timestamp,
      });
    });

    // Private rooms: notify members who are not looking at this room.
    notifyPrivateMembers(room, newMessage, "🎤 Voice message", userId);
    sendPush(room, userId);
  });

  handle("sendAttachment", async (data, acknowledge) => {
    const reply = typeof acknowledge === "function" ? acknowledge : () => {};
    const reject = (message) => { reply({ ok: false, error: message }); if (typeof acknowledge !== "function") fail(message); };
    const MAX_BYTES = 3 * 1024 * 1024;
    const file = data?.file;
    const name = String(data?.name || "file").replace(/[\\/\r\n]/g, "_").slice(0, 120);
    const mimeType = String(data?.mimeType || "").toLowerCase().split(";")[0].slice(0, 100);
    if (data?.caption != null && typeof data.caption !== "string") return reject("Enter a valid caption.");
    const caption = (data?.caption || "").trim();
    if (caption.length > 2000) return reject("Captions can be at most 2000 characters.");
    const allowed = new Set(["image/jpeg", "image/png", "image/webp", "image/gif", "application/pdf", "text/plain"]);
    if (!Buffer.isBuffer(file) || !file.length || file.length > MAX_BYTES || !allowed.has(mimeType)) return reject("Send an image, PDF, or text file up to 3 MB.");
    const room = await Room.findOne({ roomName: data?.room });
    if (!room || !room.members.some((id) => String(id) === userId) || (room.bannedMembers || []).some((id) => String(id) === userId)) return reject("You don't have access to that chat.");
    if (!canSendToRoom(room, userId)) return reject("You cannot send messages in this group.");
    if (requestPending(room)) return reject("The message request must be accepted first.");
    if (room.isDirect) {
      const peerId = room.members.find((id) => String(id) !== userId);
      const peer = peerId && await User.findById(peerId).select("blockedUsers isDeleted");
      const sender = await User.findById(userId).select("blockedUsers");
      if (!peer || peer.isDeleted) return reject("This account has been deleted.");
      if ((sender?.blockedUsers || []).some((id) => String(id) === String(peerId))) return reject("You blocked this user. Unblock them to send messages.");
      if ((peer?.blockedUsers || []).some((id) => String(id) === userId)) return reject("This user blocked you. You can't send messages.");
    }
    const clientMessageId = typeof data?.clientMessageId === "string" && /^[a-zA-Z0-9-]{1,80}$/.test(data.clientMessageId) ? data.clientMessageId : undefined;
    if (clientMessageId) {
      const existing = await Message.findOne({ userId: socket.data.user._id, clientMessageId });
      if (existing) return existing.room === room.roomName && existing.attachment?.id ? reply({ ok: true, message: existing }) : reject("This file request conflicts with another message.");
    }
    const recipients = room.isDirect ? room.members.filter((id) => String(id) !== userId) : [];
    const attachment = await Attachment.create({ room: room.roomName, userId: socket.data.user._id, data: file, name, mimeType, size: file.length });
    let newMessage;
    try { newMessage = await Message.create({ user: socket.data.user.username, userId: socket.data.user._id, clientMessageId, text: caption, attachment: { id: attachment._id, name, mimeType, size: file.length }, timestamp: new Date(), room: room.roomName, deliveredTo: [], readBy: [socket.data.user._id] }); }
    catch (error) {
      await removeUnreferencedMedia(Message, Attachment, "attachment.id", attachment._id);
      if (error.code === 11000 && clientMessageId) {
        const existing = await Message.findOne({ userId: socket.data.user._id, clientMessageId });
        if (existing?.room === room.roomName && existing.attachment?.id) return reply({ ok: true, message: existing });
      }
      throw error;
    }
    reply({ ok: true, message: newMessage });
    io.to(chatRoom(room.roomName)).emit("message", newMessage);
    recipients.forEach((id) => {
      io.to(userRoom(id)).emit("message", newMessage);
      io.to(userRoom(id)).emit("directNotification", { id: String(newMessage._id), room: newMessage.room, title: newMessage.user, text: caption || (mimeType.startsWith("image/") ? "📷 Photo" : `📎 ${name}`), timestamp: newMessage.timestamp });
    });
    notifyPrivateMembers(room, newMessage, caption || (mimeType.startsWith("image/") ? "📷 Photo" : `📎 ${name}`), userId);
    sendPush(room, userId);
  });

  handle("messageReceived", async ({ messageId }) => {
    const message = await Message.findById(messageId);
    if (!message || String(message.userId) === userId) return;
    const room = await Room.findOne({ roomName: message.room });
    if (!room?.isDirect || !room.members.some((id) => String(id) === userId)) return;

    await Message.updateOne({ _id: message._id }, { $addToSet: { deliveredTo: socket.data.user._id } });
    io.to(userRoom(message.userId)).emit("messageDelivered", {
      messageId: String(message._id), recipientId: userId, room: message.room,
    });
  });

  handle("markRead", async ({ room: roomName }) => {
    const room = await Room.findOne({ roomName });
    if (!room || !room.members.some((id) => String(id) === userId)) return;
    const unread = await Message.find({ room: roomName, userId: { $ne: socket.data.user._id }, readBy: { $ne: socket.data.user._id } }).select("_id userId");
    if (!unread.length) return;
    await Message.updateMany({ _id: { $in: unread.map((message) => message._id) } }, { $addToSet: { readBy: socket.data.user._id, deliveredTo: socket.data.user._id } });
    unread.forEach((message) => io.to(userRoom(message.userId)).emit("messageRead", { messageId: String(message._id), readerId: userId, room: roomName }));
    socket.emit("roomRead", { room: roomName });
  });

  socket.on("getPresence", (ids, done) => {
    const status = (ids || []).reduce((result, id) => ({ ...result, [String(id)]: onlineUsers.has(String(id)) }), {});
    done?.(status);
  });

  handle("editMessage", async ({ messageId, text }) => {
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
    await message.save();
    io.to(chatRoom(message.room)).emit("messageUpdated", message);
  });

  handle("deleteMessage", async ({ messageId }, acknowledge) => {
    const reply = typeof acknowledge === "function" ? acknowledge : () => {};
    try {
      const { message, room } = await deleteForEveryone(messageId, userId);
      io.to([chatRoom(message.room), ...room.members.map(userRoom)]).emit("messageDeleted", message);
      reply({ ok: true });
    } catch (error) {
      if (!error.expected) console.error("Message deletion failed:", error.message);
      const text = error.expected ? error.message : "Couldn't delete that message. Please try again.";
      reply({ ok: false, error: text });
      if (typeof acknowledge !== "function") fail(text);
    }
  });

  handle("joinRoom", async (room) => {
    const requested = await Room.findOne({ roomName: room });
    if (!requested || !requested.members.some((id) => String(id) === String(socket.data.user._id)) || (requested.bannedMembers || []).some((id) => String(id) === userId) || (requested.isDirect && requested.requestStatus && requested.requestStatus !== "accepted")) return;
    socket.join(chatRoom(room));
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
      if (!room || !room.members.some((id) => String(id) === userId) || (room.bannedMembers || []).some((id) => String(id) === userId) || requestPending(room) || !canSendToRoom(room, userId) || await directBlockMessage(room)) return;
      if (sequence !== typingSequence || !socket.connected || !socket.rooms.has(chatRoom(roomName))) return;
      socket.to(chatRoom(roomName)).emit("typing", { room: roomName, userId, username: socket.data.user.username, source: socket.id, active: data.active });
    } catch (error) {
      console.error("Typing status failed:", error.message);
    }
  });

  socket.on("leaveRoom", (room) => {
    socket.leave(chatRoom(room));
  });

  socket.on("disconnect", () => {
    const count = (onlineUsers.get(userId) || 1) - 1;
    if (count > 0) onlineUsers.set(userId, count);
    else {
      onlineUsers.delete(userId);
      const lastSeen = new Date();
      User.updateOne({ _id: socket.data.user._id }, { lastSeen }).catch((error) => console.error("lastSeen update failed:", error));
      broadcastPresence(userId, false, lastSeen);
    }
  });


  socket.on("error", (error) => {
    console.error("Error:", error);
  });
});

app.use("/api", (req, res) => res.status(404).json({ error: "That endpoint doesn't exist." }));
app.use(errorMiddleware);

const PORT = process.env.PORT || 5000;
server.listen(PORT, () => {
  console.log(`Server is running on port ${PORT}`);
});
