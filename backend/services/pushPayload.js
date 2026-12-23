// Android notifications reveal the conversation identity, never message content.
function pushNotification(room, sender, platform) {
  if (platform !== "android") return { title: "Whisper", body: "New message" };
  const title = room.isDirect ? (sender?.displayName || sender?.username || "Whisper") : (room.displayName || room.roomName || "Whisper");
  return { title: String(title).trim() || "Whisper", body: "New message" };
}
module.exports = { pushNotification };
