const isRoomAdmin = (room, userId) => String(room.owner) === String(userId) || (room.admins || []).some((id) => String(id) === String(userId));
const canSendToRoom = (room, userId) => Boolean(room && (room.isDirect || isRoomAdmin(room, userId) || (!room.adminsOnlyMessages && !(room.mutedMembers || []).some((id) => String(id) === String(userId)))));
module.exports = { isRoomAdmin, canSendToRoom };
