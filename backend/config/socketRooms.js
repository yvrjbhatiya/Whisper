exports.chatRoom = (name) => `chat:${String(name)}`;
exports.userRoom = (id) => `user:${String(id)}`;
exports.chatSyncRoom = "delta:v1";
exports.chatSyncActiveRoom = "delta:active";
exports.memberRooms = (room) => {
  const banned = new Set((room.bannedMembers || []).map(String));
  return room.members.filter((member) => !banned.has(String(member))).map(exports.userRoom);
};
