export function matchesSource(source, entry) {
  return Boolean(source && entry && source.name === entry.source && !source.kicked &&
    (source.isDirect || source.isPrivate) && Boolean(source.isDirect) === entry.isDirect &&
    (!entry.isDirect || !source.peerId || String(source.peerId) === entry.peer));
}

export function conversationRows(rooms, previews, encrypted = [], counts = {}, labels = {}) {
  const sources = new Map(rooms.map(room => [room.name,room]));
  const rows = [];
  for (const entry of encrypted) {
    const source = sources.get(entry.source);
    if (source?.kicked) continue;
    const linked = matchesSource(source,entry);
    if (linked) sources.delete(entry.source);
    const original = linked ? source : null;
    const preview = labels[entry.name];
    if (preview?.hiddenFromHome || (original?.historyCleared && !Object.hasOwn(labels,entry.name))) continue;
    rows.push({
      ...original, ...entry,
      name: original?.name || entry.name,
      encryptedRoom: entry.name,
      peerId: entry.isDirect ? entry.peer : undefined,
      securePreview: preview,
      unreadCount: (counts[entry.name] || 0) + (original?.historyCleared ? 0 : original?.unreadCount || 0),
    });
  }
  for (const source of sources.values()) if (!source.historyCleared) rows.push(source);
  const time = room => new Date(room.securePreview?.timestamp || previews[room.name]?.timestamp || 0).getTime();
  return rows.sort((a,b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) ||
    time(b) - time(a) || (b.unreadCount || 0) - (a.unreadCount || 0));
}
