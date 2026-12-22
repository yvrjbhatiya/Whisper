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
const errorMiddleware = require("./middlewares/errorMiddleware");
const Message = require("./models/Message");
const Room = require("./models/Room");
const Voice = require("./models/Voice");
const User = require("./models/User");
const { getSessionUser } = require("./controllers/userController");
const db = require("./config/db");

const app = express();
app.use(cors());
app.use(express.json());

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
const userRoom = (id) => `user:${String(id)}`;
const broadcastPresence = (userId, online, lastSeen) => io.emit("userPresence", { userId: String(userId), online, lastSeen });

// Notifies every other member of a private room (they are not joined to its socket room).
const notifyPrivateMembers = (room, message, preview, senderId) => {
console.log("notifyPrivate", room.roomName, "private:", room.isPrivate, "direct:", room.isDirect, "members:", room.members.length);
  if (!room.isPrivate || room.isDirect) return;

  room.members
    .filter((id) => String(id) !== String(senderId))
    .forEach((id) =>
      io.to(userRoom(id)).emit("roomNotification", {
        id: String(message._id),
        messageId: String(message._id),
        room: message.room,
        senderName: message.user,
        userId: String(message.userId),
        text: preview,
        timestamp: message.timestamp,
      }),
    );
};

// Routes
app.use("/api/users", userRoutes);
app.use("/api/rooms", roomRoutes);
app.use("/api/messages", messageRoutes);
app.use("/api/app-update", appUpdateRoutes);

io.use(async (socket, next) => {
  const user = await getSessionUser(socket.handshake.auth?.token);
  if (!user) return next(new Error("Authentication required"));
  socket.data.user = user;
  next();
});

// Socket.io events
io.on("connection", (socket) => {
  const userId = String(socket.data.user._id);
  const fail = (message) => socket.emit("appError", { message });
  // Registers a socket handler; if it throws, the user gets a visible error instead of silence.
  const fallbackErrors = {
    sendMessage: "Your message couldn't be sent. Please try again.",
    editMessage: "Couldn't edit that message. Please try again.",
    deleteMessage: "Couldn't delete that message. Please try again.",
    joinRoom: "Couldn't open that room. Please try again.",
  };
  const handle = (event, handler) =>
    socket.on(event, async (...args) => {
      try {
        await handler(...args);
      } catch (error) {
        console.error(`Socket "${event}" failed:`, error);
        if (fallbackErrors[event]) fail(fallbackErrors[event]);
      }
    });
  socket.join(userRoom(userId));
  const firstConnection = !onlineUsers.has(userId);
  onlineUsers.set(userId, (onlineUsers.get(userId) || 0) + 1);
  if (firstConnection) broadcastPresence(userId, true);
  socket.emit("presenceSnapshot", [...onlineUsers.keys()]);
  handle("sendMessage", async (data) => {
    console.log("sendMessage received:", data?.message?.room);
    const text = String(data?.message?.text ?? "").trim();
    if (!text) return;
    if (text.length > 2000) return fail("Messages can be at most 2000 characters.");
    const room = await Room.findOne({ roomName: data.message.room });
    if (!room || !room.members.some((id) => String(id) === userId) || (room.bannedMembers || []).some((id) => String(id) === userId)) return fail("You don't have access to that room.");
    if (room.isDirect) {
      const peerId = room.members.find((id) => String(id) !== userId);
      const peer = peerId && await User.findById(peerId).select("blockedUsers");
      if ((peer?.blockedUsers || []).some((id) => String(id) === userId) || (socket.data.user.blockedUsers || []).some((id) => String(id) === String(peerId))) return fail("This conversation is unavailable.");
    }
    const recipients = room.isDirect ? room.members.filter((id) => String(id) !== userId) : [];
    let replyTo;
    if (data.message.replyToId) {
      const original = await Message.findOne({ _id: data.message.replyToId, room: room.roomName }).select("user text voice deleted");
      if (original) replyTo = { id: original._id, user: original.user, text: original.deleted ? "Message deleted" : (original.text || (original.voice ? "Voice message" : "Message")) };
    }
    const newMessage = new Message({
      user: socket.data.user.username,
      userId: socket.data.user._id,
      text,
      timestamp: new Date(),
      room: data.message.room,
      replyTo,
      // A message is only "delivered" after the recipient's client confirms it.
      deliveredTo: [],
      readBy: [socket.data.user._id],
    });

    await newMessage.save();

    // Room delivery is instant for the open conversation; user rooms ensure DMs
    // arrive even when the recipient is looking elsewhere.
    io.to(data.message.room).emit("message", newMessage);
    recipients.forEach((id) => {
      io.to(userRoom(id)).emit("message", newMessage);
      io.to(userRoom(id)).emit("directNotification", {
        id: String(newMessage._id), room: newMessage.room, title: newMessage.user,
        text: newMessage.text, timestamp: newMessage.timestamp,
      });
    });

    // Private rooms: notify members who are not looking at this room.
    notifyPrivateMembers(room, newMessage, newMessage.text, userId);
  });

  handle("reactMessage", async ({ messageId, emoji }) => {
    const reaction = String(emoji || "").trim();
    if (!reaction || reaction.length > 16) return;
    const message = await Message.findById(messageId);
    if (!message || message.deleted) return;
    const room = await Room.findOne({ roomName: message.room });
    if (!room?.members.some((id) => String(id) === userId)) return;
    const item = (message.reactions || []).find((entry) => entry.emoji === reaction);
    if (item) {
      const reacted = item.userIds.some((id) => String(id) === userId);
      item.userIds = reacted ? item.userIds.filter((id) => String(id) !== userId) : [...item.userIds, socket.data.user._id];
      if (!item.userIds.length) message.reactions = message.reactions.filter((entry) => entry.emoji !== reaction);
    } else message.reactions.push({ emoji: reaction, userIds: [socket.data.user._id] });
    await message.save();
    io.to(message.room).emit("messageUpdated", message);
  });

  handle("sendVoice", async (data) => {
    const MAX_SECONDS = 125;
    const MAX_BYTES = 3 * 1024 * 1024;
    const audio = data?.audio;
    const mimeType = String(data?.mimeType || "audio/webm").split(";")[0].slice(0, 50);
    const duration = Math.round(Number(data?.duration) || 0);
    if (!Buffer.isBuffer(audio) || !audio.length) return fail("That voice message was empty.");
    if (audio.length > MAX_BYTES || duration > MAX_SECONDS) return fail("Voice messages can be at most 2 minutes long.");
    if (!mimeType.startsWith("audio/") && !mimeType.startsWith("video/")) return fail("That voice message isn't valid.");
    const room = await Room.findOne({ roomName: data.room });
    if (!room || !room.members.some((id) => String(id) === userId) || (room.bannedMembers || []).some((id) => String(id) === userId)) return fail("You don't have access to that room.");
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
    await newMessage.save();
    io.to(data.room).emit("message", newMessage);
    recipients.forEach((id) => {
      io.to(userRoom(id)).emit("message", newMessage);
      io.to(userRoom(id)).emit("directNotification", {
        id: String(newMessage._id), room: newMessage.room, title: newMessage.user,
        text: "🎤 Voice message", timestamp: newMessage.timestamp,
      });
    });

    // Private rooms: notify members who are not looking at this room.
    notifyPrivateMembers(room, newMessage, "🎤 Voice message", userId);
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
    if (!message || message.deleted || (message.userId && String(message.userId) !== String(socket.data.user._id)) || (!message.userId && message.user !== socket.data.user.username)) return;
    if (message.voice?.id) return fail("Voice messages can't be edited.");
    const nextText = text?.trim();
    if (!nextText || nextText.length > 2000) return fail("Messages must be between 1 and 2000 characters.");
    message.text = nextText;
    message.edited = true;
    await message.save();
    io.to(message.room).emit("messageUpdated", message);
  });

  handle("deleteMessage", async ({ messageId }) => {
    const message = await Message.findById(messageId);
    if (!message || message.deleted || (message.userId && String(message.userId) !== String(socket.data.user._id)) || (!message.userId && message.user !== socket.data.user.username)) return;
    if (message.voice?.id) {
      await Voice.deleteOne({ _id: message.voice.id });
      message.voice = undefined;
    }
    message.text = "Message deleted";
    message.deleted = true;
    await message.save();
    io.to(message.room).emit("messageDeleted", message);
  });

  handle("joinRoom", async (room) => {
    const requested = await Room.findOne({ roomName: room });
    if (!requested || (requested.isPrivate && !requested.members.some((id) => String(id) === String(socket.data.user._id))) || (requested.bannedMembers || []).some((id) => String(id) === userId)) return;
    if (!requested.isPrivate && !requested.isDirect && !requested.members.some((id) => String(id) === userId)) {
      requested.members.push(socket.data.user._id);
      await requested.save();
    }
    socket.join(room);
    console.log(`User joined room: ${room}`);
  });

  socket.on("leaveRoom", (room) => {
    socket.leave(room);
    console.log(`User left room: ${room}`);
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
