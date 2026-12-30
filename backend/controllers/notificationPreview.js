const Message = require("../models/Message");
const Room = require("../models/Room");
const User = require("../models/User");
const { validPreviewTicket } = require("../services/pushPayload");
const { canSendPush } = require("../services/notificationPolicy");
const { canReadRoom } = require("../services/roomPermissions");
const { contactsFor, visible } = require("../services/privacy");

function previewText(message) {
  if (message.voice?.id) return "Voice message";
  if (message.attachment?.id) {
    const type = message.attachment.mimeType || "";
    if (type === "image/gif") return "GIF";
    if (type.startsWith("image/")) return "Photo";
    if (type.startsWith("video/")) return "Video";
    if (type.startsWith("audio/")) return "Audio";
    return "Document";
  }
  return message.text?.replace(/\s+/g, " ").trim().slice(0, 240) || "New message";
}

module.exports = async function notificationPreview(req, res) {
  res.set("Cache-Control", "private, no-store");
  const { user, notificationDevice: device } = req;
  const unavailable = () => res.status(204).end();
  if (!validPreviewTicket(device, req.body) || String(device.userId) !== String(user._id)) return unavailable();
  const { room: name, messageId, timestamp } = req.body;
  if (user.hiddenMessages?.some(id => String(id) === messageId) ||
      user.clearedRooms?.some(entry => entry.room === name && Number(entry.clearedAt) >= Number(timestamp))) return unavailable();
  const [room, message] = await Promise.all([
    Room.findOne({ roomName: name }).select("roomName displayName members bannedMembers isDirect requestStatus icon").lean(),
    Message.findOne({ _id: messageId, room: name, timestamp: new Date(Number(timestamp)), deleted: { $ne: true },
      userId: { $ne: user._id }, readBy: { $ne: user._id }, privatelyReadBy: { $ne: user._id } })
      .select("userId text voice.id attachment.id attachment.mimeType").lean(),
  ]);
  if (!message?.userId || !canReadRoom(room, user._id) || !canReadRoom(room, message.userId) ||
      !canSendPush(user, room) || user.blockedUsers?.some(id => String(id) === String(message.userId))) return unavailable();
  const sender = await User.findOne({ _id: message.userId, isDeleted: { $ne: true }, blockedUsers: { $ne: user._id } })
    .select("username displayName privacySettings avatar").lean();
  if (!sender) return unavailable();
  const names = user.notificationSettings?.sender !== false;
  const previews = user.notificationSettings?.previews !== false;
  const checkContacts = names && !room.isDirect && ["contacts", "except"].includes(sender.privacySettings?.avatar);
  const contact = room.isDirect || (checkContacts && (await contactsFor(user._id, [sender._id])).has(String(sender._id)));
  const showAvatar = names && visible(sender, "avatar", user._id, contact);
  const senderName = names ? sender.displayName || sender.username : "Whisper";
  return res.json({
    kind: room.isDirect ? "direct" : "room",
    sender: names, preview: previews,
    senderId: names ? String(sender._id) : "", senderName,
    senderAvatar: showAvatar ? sender.avatar || "" : "",
    title: names && !room.isDirect ? room.displayName || room.roomName : senderName,
    roomIcon: names && !room.isDirect ? room.icon || "users" : "",
    body: previews ? previewText(message) : "New message",
  });
};
