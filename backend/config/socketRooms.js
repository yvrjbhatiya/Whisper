// Keep conversation rooms separate from per-user notification rooms.
exports.chatRoom = (name) => `chat:${String(name)}`;
exports.userRoom = (id) => `user:${String(id)}`;
