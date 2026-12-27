export function compareHistory(a, b) {
  const date = (row) => Date.parse(row.timestamp) || 0;
  return date(a) - date(b) || String(a._id).localeCompare(String(b._id), "en");
}

export function mergeHistory(older, newer) {
  return [...new Map([...older, ...newer].map((row) => [String(row._id), row])).values()].sort(compareHistory);
}

export function hasHistoryOverlap(loaded, incoming) {
  const ids = new Set(incoming.map((row) => String(row._id)));
  return loaded.some((row) => ids.has(String(row._id)));
}
