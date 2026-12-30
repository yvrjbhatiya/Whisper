const { createHmac, timingSafeEqual } = require("node:crypto");
const { protectedDestination } = require("./roomPermissions");
const ANDROID_PUSH_TTL = 24 * 60 * 60 * 1000;

function previewTicket(key, recipient, room, id, timestamp) {
  return createHmac("sha256", Buffer.from(key, "hex"))
    .update(JSON.stringify(["notification-preview", String(recipient), room, id, timestamp])).digest();
}

function validPreviewTicket(device, data, now = Date.now()) {
  const { room, messageId, timestamp, ticket } = data || {};
  if (!device?.notificationCredentialHash || typeof room !== "string" || !room || room.length > 128 ||
      protectedDestination(room) || typeof messageId !== "string" || !/^[a-f0-9]{24}$/.test(messageId) ||
      typeof timestamp !== "string" || !/^\d{13}$/.test(timestamp) || Number(timestamp) > now + 60000 ||
      Number(timestamp) < now - ANDROID_PUSH_TTL || typeof ticket !== "string" || !/^[a-f0-9]{64}$/.test(ticket)) return false;
  return timingSafeEqual(Buffer.from(ticket, "hex"),
    previewTicket(device.notificationCredentialHash, device.userId, room, messageId, timestamp));
}

function pushNotification() {
  return { title: "Whisper", body: "New message" };
}

function androidMessageData(room, message, recipientId, key) {
  const timestamp = String(new Date(message.timestamp).getTime());
  return {
    ...pushNotification(),
    room: room.roomName, kind: room.isDirect ? "direct" : "room",
    recipientId: String(recipientId), messageId: String(message._id),
    timestamp,
    ...(key && !protectedDestination(room.roomName) && {
      ticket: previewTicket(key, recipientId, room.roomName, String(message._id), timestamp).toString("hex"),
    }),
    senderId: "", senderName: "Whisper", senderAvatar: "", preview: "0",
  };
}

module.exports = { pushNotification, androidMessageData, validPreviewTicket, ANDROID_PUSH_TTL };
