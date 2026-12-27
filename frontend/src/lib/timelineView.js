export function timelineKey(message) {
  return message.clientMessageId && message.userId
    ? `client:${message.userId}:${message.clientMessageId}`
    : `message:${message._id}`;
}

export function estimateMessageHeight(message) {
  if (message.system || message.deleted) return 46;
  if (message.attachment?.mimeType?.startsWith("image/")) return 230;
  if (message.voice?.id || message.attachment?.id) return 100;
  return 50 + (message.replyTo?.id ? 40 : 0) + Math.min(240, Math.floor((message.text?.length || 0) / 34) * 19);
}

export function messageSearchText(message) {
  return `${message.user || ""} ${message.text || ""} ${message.replyTo?.text || ""}`.toLowerCase();
}

export function matchesMessage(message, needle, text = messageSearchText(message)) {
  return !message.system && !message.deleted && text.includes(needle);
}
