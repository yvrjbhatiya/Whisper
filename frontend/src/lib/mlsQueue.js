import { storageSecret } from "./deviceVault.js";

export async function openMlsQueue(prefix, roomId) {
  const name = prefix + ":pending:" + roomId;
  const bytes = await storageSecret(name);
  let key;
  try { key = await crypto.subtle.importKey("raw", bytes, "AES-GCM", false, ["encrypt", "decrypt"]); }
  finally { bytes.fill(0); }
  const db = await new Promise((resolve, reject) => {
    const open = indexedDB.open(name, 1);
    open.onupgradeneeded = () => open.result.createObjectStore("pending");
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  const encoder = new TextEncoder();
  const params = (id, iv) => ({ name: "AES-GCM", iv, additionalData: encoder.encode(name + ":" + id) });
  function transaction(mode, action) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction("pending", mode, { durability: "strict" });
      const result = action(tx.objectStore("pending"));
      tx.oncomplete = () => resolve(result?.result);
      tx.onabort = () => reject(tx.error || new Error("Pending message storage unavailable."));
    });
  }
  async function decode(record, id) {
    if (!record) return;
    if (record.id !== id) throw new Error("Invalid record.");
    const bytes = new Uint8Array(await crypto.subtle.decrypt(params(id, record.iv), key, record.data));
    try {
      const job = JSON.parse(new TextDecoder().decode(bytes));
      if (job.id !== id) throw new Error("Invalid pending message.");
      return job;
    } finally { bytes.fill(0); }
  }
  async function encode(job) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const clear = encoder.encode(JSON.stringify(job));
    try {
      const data = await crypto.subtle.encrypt(params(job.id, iv), key, clear);
      return { id:job.id, iv, data };
    } finally { clear.fill(0); }
  }
  const get = id => transaction("readonly", store => store.get(id));
  const read = async id => decode(await get(id), id);
  async function readMany(ids) {
    // One consistent IndexedDB read for the page. Authenticate each record
    // against its requested ID just as for a single read.
    const requests = [];
    await transaction("readonly", store => {
      for (const id of ids) requests.push(store.get(id));
    });
    return Promise.all(requests.map((request, i) => decode(request.result, ids[i])));
  }
  async function commit(jobs, remove = [], upload) {
    const records = await Promise.all(jobs.map(encode));
    await transaction("readwrite", store => {
      for (const id of remove) store.delete(id);
      for (const record of records) store.put(record, record.id);
      if (upload) store.put(upload, ":upload:" + jobs[0].id);
    });
  }
  let draftWrites = Promise.resolve();
  function serialize(action) {
    const task = draftWrites.then(action);
    draftWrites = task.catch(() => {});
    return task;
  }
  return {
    read, readMany, commit,
    clearTimeline: index => commit([index], ["row", "page", "unsupported", "received"].map(
      prefix => IDBKeyRange.bound(":" + prefix + ":", ":" + prefix + ";", false, true)
    )),
    async load() {
      const ranges = [IDBKeyRange.upperBound(":",true), IDBKeyRange.lowerBound(";")];
      // Fetch both ranges in one snapshot. Keep the key check in decode()
      // and never fetch :upload: blobs or history when scanning the outbox.
      const reads = [];
      await transaction("readonly", store => {
        for (const range of ranges) reads.push([store.getAllKeys(range),store.getAll(range)]);
      });
      const jobs = await Promise.all(reads.flatMap(([keys,records]) =>
        keys.result.map((id,index) => decode(records.result[index],id))));
      return jobs.filter(Boolean).sort((a,b) => a.time - b.time);
    },
    saveDraft: (text, destination) => serialize(() => text ?
      commit([{ id:":draft", text, destination }]) : commit([], [":draft"])),
    upload: id => get(":upload:" + id),
    save: job => commit([job]),
    finish: id => commit([], [id, ":upload:" + id]),
    close() {
      return draftWrites.finally(() => db.close());
    },
  };
}
