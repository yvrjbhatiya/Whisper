exports.canSendPush = (user, room) => {
  const kind = room.isDirect ? "direct" : "rooms";
  return user.notificationSettings?.enabled !== false &&
    user.notificationSettings?.[kind] !== false &&
    !(user.mutedRooms || []).includes(room.roomName);
};
