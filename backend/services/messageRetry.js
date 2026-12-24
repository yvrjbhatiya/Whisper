function matchesTextRetry(message, room, text) {
  return Boolean(message && message.room === room && message.text === text && !message.forwarded && !message.voice?.id && !message.attachment?.id);
}

module.exports = { matchesTextRetry };
