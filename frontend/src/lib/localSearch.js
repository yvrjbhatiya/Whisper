import { matchesMessage } from "./timelineView.js";

export async function* searchCachedMessages(store, rooms, term, { signal, chat = false } = {}) {
  const needle = term.trim().toLowerCase();
  if (!needle || !store) return;
  const scopes = [...new Set(rooms)];
  if (chat && scopes.length === 1) {
    const [room] = scopes;
    let before;
    for (let page = 0; page < 4 && !signal?.aborted; page++) {
      const [rows] = await store.readSearchBatch([room], 80, before);
      if (signal?.aborted) return;
      yield rows.filter((message) => matchesMessage(message, needle));
      if (rows.length < 80) return;
      before = rows.at(-1);
    }
    return;
  }
  for (let index = 0; index < scopes.length && !signal?.aborted; index += 8) {
    const batches = await store.readSearchBatch(scopes.slice(index, index + 8), 40);
    if (signal?.aborted) return;
    yield batches.flat().filter((message) => !message.deleted && (message.text || "").toLowerCase().includes(needle));
  }
}
