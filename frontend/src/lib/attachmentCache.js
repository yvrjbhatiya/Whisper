const memory = new Map();
const downloads = new Map();
export const ATTACHMENT_CACHE_LIMIT = 128 * 1024 * 1024;
const memoryLimit = 12 * 1024 * 1024;
const maxBlobBytes = 15 * 1024 * 1024;
let memoryBytes = 0;
const keyFor = (account, id) => JSON.stringify([String(account), String(id)]);
const changed = () => window.dispatchEvent(new Event("whisper-attachment-cache"));
let dbPromise;
let activeAccount;
let activeLease;
const epochKey = (account) => `whisperAttachmentEpoch:${account}`;
const revisionKey = (account) => `whisperAttachmentRevision:${account}`;

function version(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}

function bumpVersion(key) {
  try { localStorage.setItem(key, globalThis.crypto.randomUUID?.() || String(Date.now())); }
  catch { /* empty */ }
}

export function setAttachmentAccount(account) {
  const next = account ? String(account) : undefined;
  if (activeAccount === next) return;
  memory.clear();
  memoryBytes = 0;
  for (const transfer of downloads.values()) transfer.controller.abort();
  activeAccount = next;
  activeLease = next && { epoch: version(epochKey(next)), revision: version(revisionKey(next)) };
}

export function attachmentLease(account) {
  if (!activeAccount || String(account) !== activeAccount || activeLease.epoch !== version(epochKey(activeAccount))) return null;
  if (activeLease.revision !== version(revisionKey(activeAccount))) {
    setAttachmentAccount(null);
    setAttachmentAccount(account);
  }
  return activeLease;
}

export function invalidateAttachmentAccount(account) {
  if (String(account) === activeAccount) setAttachmentAccount(null);
  bumpVersion(epochKey(account));
}

function database() {
  if (!dbPromise) dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open("whisper-downloads", 2);
    let blocked = false;
    request.onupgradeneeded = (event) => {
      const files = event.oldVersion === 0 ? request.result.createObjectStore("files") : request.transaction.objectStore("files");
      const metadata = request.result.createObjectStore("metadata");
      const scan = files.openCursor();
      scan.onsuccess = () => {
        const cursor = scan.result;
        if (!cursor) return;
        if (cursor.value instanceof Blob) metadata.put({ key: cursor.key, bytes: cursor.value.size, used: 0 }, cursor.key);
        else cursor.delete();
        cursor.continue();
      };
      scan.transaction.oncomplete = () => { void trimDisk().catch(() => {}); };
    };
    request.onsuccess = () => {
      const db = request.result;
      if (blocked) { db.close(); return; }
      db.onversionchange = db.onclose = () => { db.close(); dbPromise = null; };
      resolve(db);
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => { blocked = true; reject(new Error("Storage is unavailable.")); };
  }).catch((error) => { dbPromise = null; throw error; });
  return dbPromise;
}

async function operation(mode, action) {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(["files", "metadata"], mode);
    const request = action(tx.objectStore("files"), tx.objectStore("metadata"));
    tx.oncomplete = () => resolve(request.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error("Storage operation failed."));
  });
}

function forget(key) {
  memoryBytes -= memory.get(key)?.size || 0;
  memory.delete(key);
}

function keep(key, blob) {
  forget(key);
  if (blob.size > memoryLimit) return;
  memory.set(key, blob);
  memoryBytes += blob.size;
  while (memoryBytes > memoryLimit) forget(memory.keys().next().value);
}

const accountRange = (account) => {
  const prefix = JSON.stringify([String(account)]).slice(0, -1) + ",";
  return IDBKeyRange.bound(prefix, prefix + "\uffff");
};

export async function attachmentCacheUsage(account) {
  const lease = attachmentLease(account);
  if (!lease) return { bytes: 0, count: 0 };
  const rows = await operation("readonly", (_, metadata) => metadata.getAll(accountRange(account)));
  if (lease !== attachmentLease(account)) return { bytes: 0, count: 0 };
  return { bytes: rows.reduce((sum, record) => sum + record.bytes, 0), count: rows.length };
}

function trimDisk(write) {
  const evicted = [];
  return operation("readwrite", (files, metadata) => {
    if (write) {
      if (write.lease !== attachmentLease(write.account)) return {};
      files.put(write.blob, write.key);
      metadata.put({ key: write.key, bytes: write.blob.size, used: Date.now() }, write.key);
    }
    const scan = metadata.getAll();
    scan.onsuccess = () => {
      const rows = scan.result.sort((a, b) => a.used - b.used);
      let bytes = rows.reduce((sum, row) => sum + row.bytes, 0);
      let count = rows.length;
      for (const row of rows) {
        if (bytes <= ATTACHMENT_CACHE_LIMIT && count <= 1024) break;
        files.delete(row.key);
        metadata.delete(row.key);
        evicted.push(row.key);
        bytes -= row.bytes;
        count--;
      }
    };
    return scan;
  }).then((result) => {
    for (const key of evicted) forget(key);
    if (result) changed();
    return Boolean(result);
  });
}

export function cachedAttachment(account, id) {
  return attachmentLease(account) && id ? memory.get(keyFor(account, id)) || null : null;
}

export async function loadCachedAttachment(account, id) {
  const lease = attachmentLease(account);
  if (!lease || !id) return null;
  const key = keyFor(account, id);
  if (memory.has(key)) {
    const blob = memory.get(key);
    keep(key, blob);
    return blob;
  }
  try {
    const blob = await operation("readwrite", (store, metadata) => {
      const request = store.get(key);
      request.onsuccess = () => {
        if (request.result && lease === attachmentLease(account)) metadata.put({ key, bytes: request.result.size, used: Date.now() }, key);
      };
      return request;
    });
    if (lease !== attachmentLease(account)) return null;
    if (blob) keep(key, blob);
    return blob || null;
  } catch { return null; }
}

export async function cacheAttachment(account, id, blob, lease = attachmentLease(account)) {
  if (!lease || lease !== attachmentLease(account) || !id || blob.size > maxBlobBytes) return false;
  const key = keyFor(account, id);
  keep(key, blob);
  try {
    return await trimDisk({ account, key, blob, lease }) && lease === attachmentLease(account);
  } catch { return false; }
}

export async function cacheSentMedia(account, id, binary, { mimeType, encoding }) {
  const lease = attachmentLease(account);
  if (!lease || !id || !binary) return false;
  const bytes = binary instanceof Blob ? binary : Uint8Array.from(atob(binary), (character) => character.charCodeAt(0));
  let blob = new Blob([bytes], { type: mimeType });
  if (encoding === "gzip") {
    if (typeof DecompressionStream === "undefined") return false;
    blob = await new Response(blob.stream().pipeThrough(new DecompressionStream("gzip")), { headers: { "Content-Type": mimeType } }).blob();
  }
  return cacheAttachment(account, id, blob, lease);
}

export async function removeCachedAttachment(account, id) {
  if (!account || !id) return;
  const key = keyFor(account, id);
  const preview = keyFor(account, `${id}:preview`);
  const targets = [key, preview];
  for (const target of targets) {
    downloads.get(target)?.controller.abort();
    forget(target);
  }
  await operation("readwrite", (store, metadata) => {
    metadata.delete(key);
    metadata.delete(preview);
    store.delete(preview);
    return store.delete(key);
  });
  for (const target of targets) forget(target);
  changed();
}

export async function clearCachedAttachments(account) {
  if (!account) return;
  if (attachmentLease(account)) {
    bumpVersion(revisionKey(account));
    setAttachmentAccount(null);
    setAttachmentAccount(account);
  }
  for (const key of memory.keys()) {
    if (JSON.parse(key)[0] === String(account)) forget(key);
  }
  await operation("readwrite", (store, metadata) => {
    const request = store.openKeyCursor(accountRange(account));
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      store.delete(cursor.primaryKey);
      metadata.delete(cursor.primaryKey);
      cursor.continue();
    };
    return request;
  });
  changed();
}

let transferTail = Promise.resolve();

export async function downloadAttachment(account, id, fetchMedia, onProgress) {
  const lease = attachmentLease(account);
  if (!lease) throw new Error("Chat storage is unavailable.");
  const key = keyFor(account, id);
  let transfer = downloads.get(key);
  if (!transfer || transfer.controller.signal.aborted) {
    const controller = new AbortController();
    const listeners = new Set();
    const job = { controller, listeners };
    const checkActive = () => {
      if (controller.signal.aborted || lease !== attachmentLease(account)) throw new Error("Download cancelled.");
    };
    const load = async () => {
      checkActive();
      const cached = await loadCachedAttachment(account, id);
      checkActive();
      if (cached) return cached;
      const timer = setTimeout(() => controller.abort(), 60000);
      try {
        const response = await fetchMedia(controller.signal);
        if (!response.ok) throw Object.assign(new Error("Download failed."), { status: response.status });
        const total = Number(response.headers.get("Content-Length")) || 0;
        if (total > maxBlobBytes) throw new Error("File is too large.");
        const reader = response.body?.getReader();
        const parts = [];
        let received = 0;
        if (reader) {
          try {
            for (;;) {
              const { done, value } = await reader.read();
              if (done) break;
              received += value.byteLength;
              if (received > maxBlobBytes) throw new Error("File is too large.");
              parts.push(value);
              for (const report of listeners) report(received, total);
            }
          } catch (error) {
            void reader.cancel().catch(() => {});
            throw error;
          } finally { reader.releaseLock(); }
        }
        const blob = reader ? new Blob(parts, { type: response.headers.get("Content-Type") || "" }) : await response.blob();
        if (blob.size > maxBlobBytes) throw new Error("File is too large.");
        checkActive();
        await cacheAttachment(account, id, blob, lease);
        checkActive();
        return blob;
      } finally { clearTimeout(timer); controller.abort(); }
    };
    job.promise = transferTail.then(load).finally(() => {
      if (downloads.get(key) === job) downloads.delete(key);
    });
    transferTail = job.promise.catch(() => {});
    downloads.set(key, job);
    transfer = job;
  }
  if (onProgress) transfer.listeners.add(onProgress);
  try { return await transfer.promise; }
  finally { transfer.listeners.delete(onProgress); }
}
