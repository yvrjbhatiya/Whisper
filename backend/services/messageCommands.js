const mongoose = require("mongoose");
const Message = require("../models/Message");
const Room = require("../models/Room");
const User = require("../models/User");
const Voice = require("../models/Voice");
const Attachment = require("../models/Attachment");
const MessageCommand = require("../models/MessageCommand");
const { canSendToRoom, canReadRoom } = require("./roomPermissions");
const { deleteForEveryone } = require("./messageDeletion");
const { commandError } = require("./messageCommandInput");
const { matchesTextRetry } = require("./messageRetry");

const same = (a, b) => String(a) === String(b);
const includes = (values, value) => (values || []).some((entry) => same(entry, value));

function visible(message, user) {
  const cleared = (user.clearedRooms || []).find((entry) => entry.room === message?.room)?.clearedAt;
  return message && !includes(user.hiddenMessages, message._id) &&
    (!cleared || new Date(message.timestamp) > new Date(cleared));
}

async function requireSend(room, user, session) {
  if (!canSendToRoom(room, user._id)) throw commandError(403, "You cannot send messages in this group.");
  if (!room.isDirect) return;
  const peerId = room.members.find((id) => !same(id, user._id));
  const peer = await User.findById(peerId).select("blockedUsers isDeleted").session(session);
  if (!peer || peer.isDeleted || includes(peer.blockedUsers, user._id) || includes(user.blockedUsers, peerId))
    throw commandError(403, "This chat is unavailable.");
}

async function replyPreview(id, room, user, session) {
  const original = await Message.findOne({ _id: id, room }).session(session);
  if (!visible(original, user)) return { id, user: "", text: "Message deleted" };
  const media = original.attachment?.id ? (original.attachment.mimeType?.startsWith("image/") ? "Photo" : original.attachment.name || "File")
    : original.voice?.id ? "Voice message" : "Message";
  return { id, user: original.deleted ? "" : original.user,
    text: (original.deleted ? "Message deleted" : original.text || media).slice(0, 220) };
}

async function writeMedia(kind, source, query, data, session) {
  const model = kind === "voice" ? Voice : Attachment;
  let bytes = query.bytes;
  let mimeType = query.mimeType;
  let name = query.name;
  let duration = query.duration;
  if (source) {
    const original = await model.findOne({ _id: source[kind].id, room: source.room }).session(session);
    if (!original) throw commandError(404, "That attachment is unavailable.");
    ({ data: bytes, mimeType, name } = original);
    duration = source.voice?.duration;
  }
  const [file] = await model.create([{ room: data.room, userId: data.userId, data: bytes, mimeType, size: bytes.length,
    ...(kind === "attachment" && { name }),
  }], { session });
  data[kind] = kind === "voice" ? { id: file._id, duration, mimeType } : { id: file._id, name, size: file.size, mimeType };
}

async function createMessage(query, room, user, session) {
  const data = { room: room.roomName, user: user.username, userId: user._id, clientMessageId: query.id,
    text: query.text, readBy: [user._id], deliveredTo: [], mediaGroupId: query.mediaGroupId };
  if (query.replyTo) data.replyTo = await replyPreview(query.replyTo, data.room, user, session);
  if (query.kind === "voice" || query.kind === "attachment") await writeMedia(query.kind, null, query, data, session);
  if (query.kind === "forward") {
    const source = await Message.findById(query.target).session(session);
    if (!visible(source, user) || source.deleted || source.system) throw commandError(404, "That message is unavailable.");
    if (!canReadRoom(await Room.findOne({ roomName: source.room }).session(session), user._id))
      throw commandError(403, "The original chat is unavailable.");
    Object.assign(data, { text: source.text || "", forwarded: true, originUserId: source.originUserId || source.userId });
    if (source.attachment?.id) await writeMedia("attachment", source, query, data, session);
    else if (source.voice?.id) await writeMedia("voice", source, query, data, session);
  }
  const [message] = await Message.create([data], { session });
  return message;
}

async function applyCommand(query, actorId, session) {
  const key = `${actorId}:${query.id}`;
  const user = await User.findOne({ _id: actorId, isDeleted: { $ne: true } }).session(session);
  const room = await Room.findOne({ roomName: query.room }).session(session);
  if (!user || !canReadRoom(room, user._id)) throw commandError(403, "This chat is unavailable.");
  const recorded = await MessageCommand.findById(key).session(session);
  if (recorded) {
    if (recorded.fingerprint !== query.fingerprint) throw commandError(409, "This operation ID is already in use.");
    const message = recorded.messageId && await Message.findOne({ _id: recorded.messageId, room: query.room }).session(session);
    return { room, message: visible(message, user) ? message : null, replay: true };
  }
  if (query.kind !== "hide" && query.kind !== "delete") await requireSend(room, user, session);
  let message;
  if (["edit", "hide", "delete"].includes(query.kind)) {
    const target = await Message.findOne({ _id: query.target, room: query.room }).session(session);
    if (!visible(target, user)) throw commandError(404, "That message is unavailable.");
    if (query.kind === "hide") {
      await User.updateOne({ _id: user._id }, { $addToSet: { hiddenMessages: target._id } }, { session });
    } else if (query.kind === "delete") {
      try {
        ({ message } = await deleteForEveryone(target._id, user._id, user.username, { transaction: session, expectedRoom: room.roomName }));
      } catch (error) {
        if (error.expected) throw commandError(403, error.message);
        throw error;
      }
    } else {
      if (target.deleted || target.system || target.voice?.id ||
          (target.userId ? !same(target.userId, user._id) : target.user !== user.username))
        throw commandError(403, "You can’t edit that message.");
      if (target.text !== query.baseText) throw commandError(409, "This message changed on another device.");
      target.text = query.text;
      target.edited = true;
      target.increment();
      await target.save({ session });
      message = target;
    }
  } else {
    const legacy = await Message.findOne({ userId: user._id, clientMessageId: query.id }).session(session);
    if (legacy) {
      if (query.kind !== "text" || !matchesTextRetry(legacy, query.room, query.text) ||
          !same(legacy.replyTo?.id || "", query.replyTo || ""))
        throw commandError(409, "This message ID is already in use.");
      await MessageCommand.create([{ _id: key, userId: user._id, fingerprint: query.fingerprint, messageId: legacy._id }], { session });
      return { room, message: visible(legacy, user) ? legacy : null, replay: true };
    }
    message = await createMessage(query, room, user, session);
  }
  await MessageCommand.create([{ _id: key, userId: user._id, fingerprint: query.fingerprint, messageId: message?._id }], { session });
  return { room, message, replay: false };
}

async function executeMessageCommand(query, actorId) {
  const session = await mongoose.startSession();
  let outcome;
  const run = () => session.withTransaction(async () => { outcome = await applyCommand(query, actorId, session); },
    { writeConcern: { w: "majority" }, readConcern: { level: "snapshot" } });
  try {
    try { await run(); }
    catch (error) {
      if (error.code !== 11000) throw error;
      await run();
    }
    return outcome;
  } finally {
    await session.endSession();
  }
}

module.exports = { executeMessageCommand };
