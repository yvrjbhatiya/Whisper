const AVATARS = require("../config/avatars");

function pushNotification(room, sender, platform) {
  if (platform !== "android") return { title: "Whisper", body: "New message" };
  const title = room.isDirect ? (sender?.displayName || sender?.username || "Whisper") : (room.displayName || room.roomName || "Whisper");
  return { title: String(title).trim() || "Whisper", body: "New message" };
}

const short = (value, length) => Array.from(String(value || "").trim()).slice(0, length).join("");
const ANDROID_PUSH_TTL = 24 * 60 * 60 * 1000;

function androidMessageData(room, sender, message, recipientId, showPreview) {
  const mime = message.attachment?.mimeType || "";
  const fallback = message.voice?.id ? "Voice message" : mime === "image/gif" ? "GIF" :
    mime.startsWith("image/") ? "Photo" : mime.startsWith("video/") ? "Video" :
      message.attachment?.id ? message.attachment.name || "File" : "New message";
  return {
    room: room.roomName, kind: room.isDirect ? "direct" : "room",
    recipientId: String(recipientId), messageId: String(message._id),
    timestamp: String(new Date(message.timestamp).getTime()),
    title: showPreview ? short(pushNotification(room, sender, "android").title, 80) : "Whisper",
    body: showPreview ? short(message.text || fallback, 320) || "New message" : "New message",
    senderId: showPreview ? String(message.userId || "") : "",
    senderName: showPreview ? short(sender?.displayName || sender?.username, 48) || "Whisper" : "Whisper",
    senderAvatar: showPreview && sender?.privacySettings?.avatar !== "nobody" && AVATARS.includes(sender?.avatar)
      ? sender.avatar : "",
    preview: showPreview ? "1" : "0",
  };
}

module.exports = { pushNotification, androidMessageData, ANDROID_PUSH_TTL };
