export const legacyHistoryKey = (account) => `whisperHistory:${account}`;

export async function migrateHistory(repository, account, storage) {
  const key = legacyHistoryKey(account);
  const raw = storage?.getItem(key);
  if (!raw) return;
  if (!(await repository.getCheckpoint("", "legacy-history-v1"))) {
    const entries = JSON.parse(raw);
    if (!entries || typeof entries !== "object" || Array.isArray(entries))
      throw new Error("The old Whisper history could not be read.");
    for (const [room, entry] of Object.entries(entries)) {
      if (!Array.isArray(entry?.messages)) continue;
      await repository.saveMessages(room, entry.messages, { preserve: true });
    }
    await repository.setCheckpoint("", "legacy-history-v1", { importedAt: Date.now() });
  }
  if (storage.getItem(key) === raw) storage.removeItem(key);
}
