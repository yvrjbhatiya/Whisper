const isRoomAdmin = (room, userId) => String(room.owner) === String(userId) || (room.admins || []).some((id) => String(id) === String(userId));
const protectedDestination = (name) => typeof name === "string" && /^(?:mls-fixture-|mls:|matrix:|![^\s:]+:|![\w-]{43}$)/i.test(name.trim());
const permitsPosting = (room, userId) => Boolean(room && (room.isDirect || isRoomAdmin(room, userId) || (!room.adminsOnlyMessages && !(room.mutedMembers || []).some((id) => String(id) === String(userId)))));
const canSendToRoom = (room, userId) => permitsPosting(room,userId) && !require("../mls/policy").requiresEncryption(room) && !protectedDestination(room.roomName);
const requestPending = (room) => Boolean(room?.isDirect && room.requestStatus && room.requestStatus !== "accepted");
const isRoomMember = (room, userId) => Boolean(room?.members?.some((id) => String(id) === String(userId)) &&
  !(room.bannedMembers || []).some((id) => String(id) === String(userId)));
const canReadRoom = (room, userId) => isRoomMember(room, userId) && !requestPending(room);
module.exports = { permitsPosting, isRoomAdmin, canSendToRoom, canReadRoom, isRoomMember, requestPending, protectedDestination };
