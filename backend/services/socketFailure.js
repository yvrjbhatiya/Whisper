// Acknowledged sends must receive an error response; other events use the
// existing app-error channel. Never notify twice for the same failure.
function reportSocketFailure(event, args, fallbackErrors, fail) {
  const message = fallbackErrors[event];
  if (!message) return;
  const callback = args[args.length - 1];
  if (["sendMessage", "sendAttachment", "sendVoice", "deleteMessage"].includes(event) && typeof callback === "function") {
    callback({ ok: false, error: message });
  } else {
    fail(message);
  }
}

module.exports = { reportSocketFailure };
