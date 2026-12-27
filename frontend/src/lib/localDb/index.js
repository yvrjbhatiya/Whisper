import { Capacitor, registerPlugin } from "@capacitor/core";
import { clearCachedAttachments, invalidateAttachmentAccount } from "../attachmentCache";
import { indexedDbAdapter } from "./indexedDb";
import { legacyHistoryKey, migrateHistory } from "./migrate";
import { openRepository } from "./repository";

export const nativeStorage = registerPlugin("WhisperLocalStorage");
const adapter = Capacitor.getPlatform() === "android" ? nativeStorage : indexedDbAdapter();
const accounts = new Map();
const purges = new Map();
const purgePrefix = "whisperLocalPurge:";
const getStorage = () => {
  try { return localStorage; } catch { return undefined; }
};

export function openChatStorage(accountId) {
  const account = String(accountId || "");
  if (!account) return Promise.reject(new Error("A local account is required."));
  if (accounts.has(account)) return accounts.get(account).ready;
  const entry = {};
  const storage = getStorage();
  let needsPurge;
  try { needsPurge = storage?.getItem(purgePrefix + account); } catch { /* empty */ }
  const pending = purges.get(account) || (needsPurge && purgeChatStorage(account, { discardPending: needsPurge === "delete" }));
  entry.ready = (async () => {
    await pending;
    if (accounts.get(account) !== entry) throw new Error("This local account was signed out.");
    const generation = globalThis.crypto.randomUUID?.() || Array.from(globalThis.crypto.getRandomValues(new Uint8Array(16))).join("-");
    entry.repository = await openRepository(adapter, account, generation);
    if (accounts.get(account) !== entry) {
      entry.repository.close();
      throw new Error("This local account was signed out.");
    }
    try { await migrateHistory(entry.repository, account, storage); }
    catch (error) {
      console.warn("Whisper legacy history migration is pending.", error.name);
    }
    if (accounts.get(account) !== entry) throw new Error("This local account was signed out.");
    return entry.repository;
  })().catch((error) => {
    if (accounts.get(account) === entry) accounts.delete(account);
    throw error;
  });
  accounts.set(account, entry);
  return entry.ready;
}

export function closeChatStorage(accountId) {
  const account = String(accountId);
  const existing = accounts.get(account);
  accounts.delete(account);
  existing?.repository?.close();
  return existing?.ready;
}

export function purgeChatStorage(accountId, { discardPending = false } = {}) {
  if (!accountId) return Promise.resolve();
  const account = String(accountId);
  const storage = getStorage();
  invalidateAttachmentAccount(account);
  const marker = purgePrefix + account;
  try {
    discardPending ||= storage?.getItem(marker) === "delete";
    storage?.setItem(marker, discardPending ? "delete" : "1");
  } catch { /* empty */ }
  const existing = closeChatStorage(account);
  if (purges.has(account)) {
    const inFlight = purges.get(account);
    return discardPending ? inFlight.catch(() => {}).then(() => purgeChatStorage(account, { discardPending: true })) : inFlight;
  }
  const purge = (async () => {
    await existing?.catch(() => {});
    const results = await Promise.allSettled([adapter.purge({ account, preservePending: !discardPending }), clearCachedAttachments(account)]);
    storage?.removeItem(legacyHistoryKey(account));
    for (const key of ["whisperRooms", "whisperProfiles", "whisperRecentEntitySearches", `whisperRecentEntitySearches:${account}`]) storage?.removeItem(key);
    const failure = results.find(({ status }) => status === "rejected");
    if (failure) throw failure.reason;
    if (discardPending || storage?.getItem(marker) !== "delete") storage?.removeItem(marker);
  })().finally(() => purges.delete(account));
  purges.set(account, purge);
  return purge;
}

export async function retryStorageCleanup() {
  const storage = getStorage();
  if (!storage) return;
  const accounts = Object.keys(storage).filter((key) => key.startsWith(purgePrefix)).map((key) => key.slice(purgePrefix.length));
  await Promise.allSettled(accounts.map((account) =>
    purgeChatStorage(account, { discardPending: storage.getItem(purgePrefix + account) === "delete" })));
}
