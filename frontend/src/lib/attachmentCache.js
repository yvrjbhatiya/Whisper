// Downloaded data is kept per Whisper account in the device's app storage.
const memory = new Map();
const keyFor = (account, id) => JSON.stringify([String(account), String(id)]);
const changed = () => window.dispatchEvent(new Event("whisper-attachment-cache"));
let dbPromise;

function database() {
  if (!dbPromise) dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open("whisper-downloads", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("files");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("Storage is unavailable."));
  }).catch((error) => { dbPromise = null; throw error; });
  return dbPromise;
}

async function operation(mode, action) {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("files", mode);
    const request = action(tx.objectStore("files"));
    tx.oncomplete = () => resolve(request.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error("Storage operation failed."));
  });
}

export function cachedAttachment(account, id) {
  return account && id ? memory.get(keyFor(account, id)) || null : null;
}

export async function loadCachedAttachment(account, id) {
  if (!account || !id) return null;
  const key = keyFor(account, id);
  if (memory.has(key)) return memory.get(key);
  try {
    const blob = await operation("readonly", (store) => store.get(key));
    if (blob) { memory.set(key, blob); changed(); }
    return blob || null;
  } catch { return null; }
}

export async function cacheAttachment(account, id, blob) {
  if (!account || !id) return false;
  const key = keyFor(account, id);
  memory.set(key, blob);
  changed();
  try {
    await operation("readwrite", (store) => store.put(blob, key));
    return true;
  } catch { return false; }
}

export async function removeCachedAttachment(account, id) {
  if (!account || !id) return;
  const key = keyFor(account, id);
  await operation("readwrite", (store) => store.delete(key));
  memory.delete(key);
  changed();
}

export async function clearCachedAttachments(account) {
  if (!account) return;
  await operation("readwrite", (store) => {
    const request = store.openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      try { if (JSON.parse(cursor.key)[0] === String(account)) cursor.delete(); } catch { /* Ignore unrelated keys. */ }
      cursor.continue();
    };
    return request;
  });
  for (const key of memory.keys()) {
    try { if (JSON.parse(key)[0] === String(account)) memory.delete(key); } catch { /* Ignore unrelated keys. */ }
  }
  changed();
}
