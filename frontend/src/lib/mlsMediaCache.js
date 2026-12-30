const byteLimit = 32 * 1024 * 1024;
const itemLimit = 128;

export function evictions(entries) {
  let size = 0;
  const remove = [];
  entries.sort((a,b) => b.time - a.time).forEach(({ id, bytes }, index) => {
    size += bytes;
    if (size > byteLimit || index >= itemLimit) remove.push(id);
  });
  return remove;
}

export async function cachedCiphertext(scope, id, value) {
  if (!scope || !id) return;
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open(scope + ":media", 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore("access");
      request.result.createObjectStore("bytes");
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(["access","bytes"], "readwrite");
      const index = tx.objectStore("access"), blobs = tx.objectStore("bytes");
      let result;
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(tx.error);
      const drop = key => { blobs.delete(key); index.delete(key); };
      const touch = blob => index.put({ id, bytes:blob.size, time:Date.now() }, id);
      if (value === null) drop(id);
      else if (value) {
        blobs.put(value, id);
        touch(value);
        const all = index.getAll();
        all.onsuccess = () => evictions(all.result).forEach(drop);
      } else {
        const read = blobs.get(id);
        read.onsuccess = () => {
          result = read.result;
          if (result) touch(result);
        };
      }
    });
  } finally { db.close(); }
}
