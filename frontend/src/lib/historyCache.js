// A bounded, account-scoped snapshot lets previously opened chats render before sync.
const prefix = "whisperHistory:";
const keyFor = (account) => `${prefix}${String(account)}`;
const MAX_ROOMS = 20;
const MAX_MESSAGES = 200;

function read(account) {
  if (!account) return {};
  try {
    const value = JSON.parse(localStorage.getItem(keyFor(account)) || "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch { return {}; }
}
function write(account, value) {
  const entries = Object.entries(value).sort((a, b) => (b[1]?.savedAt || 0) - (a[1]?.savedAt || 0));
  while (entries.length) {
    try { localStorage.setItem(keyFor(account), JSON.stringify(Object.fromEntries(entries))); return; }
    catch { entries.pop(); }
  }
  try { localStorage.removeItem(keyFor(account)); } catch { /* Storage may be disabled. */ }
}
export function getCachedHistory(account, room) {
  const entry = read(account)[room];
  return Array.isArray(entry?.messages) ? entry.messages.filter((message) => message && message.room === room) : null;
}
export function saveCachedHistory(account, room, messages) {
  if (!account || !room || !Array.isArray(messages)) return;
  const data = read(account);
  Object.defineProperty(data, room, { value: { savedAt: Date.now(), messages: messages.filter((message) => message && message.room === room && !message.pendingState).slice(-MAX_MESSAGES) }, enumerable: true, configurable: true, writable: true });
  const keep = Object.entries(data).sort((a, b) => (b[1]?.savedAt || 0) - (a[1]?.savedAt || 0)).slice(0, MAX_ROOMS);
  write(account, Object.fromEntries(keep));
}
export function removeCachedHistory(account, room) {
  if (!account || !room) return;
  const data = read(account);
  delete data[room];
  write(account, data);
}
export function clearCachedHistory(account) {
  if (!account) return;
  try { localStorage.removeItem(keyFor(account)); } catch { /* Storage is optional. */ }
}
