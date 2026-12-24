// Direct chat keys can also appear as display names in older cached results.
export function chatTitle(room) {
  if (!room) return "Chat";
  const name = room.displayName?.trim();
  if (name && !/^#?dm-[a-f0-9]{24}$/i.test(name)) return name;
  if (room.peerUsername) return room.peerUsername;
  return room.isDirect || !room.isPrivate ? "Chat" : "Group";
}
