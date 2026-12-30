export function ordinaryChat(locked, room) {
  return locked instanceof Set && !locked.has(room);
}

export function chatAuthorized({ locked, granted }, room) {
  return Boolean(room && locked && (ordinaryChat(locked, room) || granted === room));
}

export function ordinaryItems(items, locked) {
  if (!locked) return [];
  return locked.size ? items.filter(item => ordinaryChat(locked, item.room)) : items;
}
