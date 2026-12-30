const partSize = 96 * 1024; 
const maxWireBytes = 3 * 1024 * 1024;

function assertLegacy(job) {
  for (const item of [job, job.command]) {
    if ((item?.protocol != null && item.protocol !== "legacy") ||
        /^(?:mls-fixture-|mls:|matrix:|![^\s:]+:|![\w-]{43}$)/i.test(String(item?.room || "").trim()))
      throw Object.assign(new Error("This conversation requires a different transport."), { permanent: true });
  }
}

export function newOperationId() {
  return globalThis.crypto.randomUUID?.() ||
    Array.from(globalThis.crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function splitMedia(file) {
  if (!file) return [];
  if (!file.size || file.size > maxWireBytes) throw new Error("Choose a file under 3 MB after compression.");
  const parts = [];
  for (let offset = 0; offset < file.size; offset += partSize) {
    const part = new Uint8Array(await file.slice(offset, offset + partSize).arrayBuffer());
    let binary = "";
    for (let i = 0; i < part.length; i += 4096) binary += String.fromCharCode(...part.subarray(i, i + 4096));
    parts.push(btoa(binary));
  }
  return parts;
}

export function frameMedia(command, media) {
  const metadata = new TextEncoder().encode(JSON.stringify(command));
  const header = new ArrayBuffer(4);
  new DataView(header).setUint32(0, metadata.length);
  return new Blob([header, metadata, media], { type: "application/octet-stream" });
}

export function nextOutboxAttempt(jobs, now) {
  const heads = new Map();
  for (const job of jobs) {
    if (job.state !== "failed" && !heads.has(job.room)) heads.set(job.room, job);
  }
  const queue = [...heads.values()];
  const ready = queue.find((job) => (job.retryAt || 0) <= now);
  return { ready, wait: ready ? 0 : Math.min(...queue.map((job) => job.retryAt - now)) };
}

export function resolveFailure(job, error, now, random = Math.random) {
  const status = Number(error.status) || 0;
  if (error.permanent || (status >= 400 && status < 500 && ![408, 425, 429].includes(status))) {
    return { ...job, state: "failed", retryAt: 0, error: error.message || "This action could not be completed." };
  }
  const attempts = (job.attempts || 0) + 1;
  const backoff = Math.min(60000, 1000 * 2 ** Math.min(attempts - 1, 7));
  const delay = Math.max(error.retryAfterMs || 0, Math.round(backoff * (0.75 + 0.25 * random())));
  return { ...job, attempts, state: "pending", retryAt: now + delay, error: "" };
}

export function createOutbox({ account, storage, send, sendMedia, onChange, onConfirmed, onError, online = () => navigator.onLine,
  clock = Date.now, locks = globalThis.navigator?.locks, broadcast = globalThis.BroadcastChannel }) {
  const owner = newOperationId();
  const stopping = new AbortController();
  const staging = new Map();
  const channel = broadcast ? new broadcast(`whisper-outbox:${account}`) : null;
  let order = 0;
  let timer, running = false, requested = false, latest = [], uploadingId;
  let enqueueTail = Promise.resolve();

  const active = () => !stopping.signal.aborted;
  const publish = (jobs) => {
    latest = jobs;
    if (active()) onChange([...new Map([...staging.values(), ...jobs].map((job) => [job.id, job])).values()]
      .map((job) => job.state === "uploading" && job.id !== uploadingId ? { ...job, state: "pending" } : job)
      .sort((a, b) => (a.sequence ?? a.queuedAt) - (b.sequence ?? b.queuedAt) || a.id.localeCompare(b.id)));
  };
  const wake = (delay = 0) => {
    if (!active()) return;
    if (running) { requested = true; return; }
    clearTimeout(timer);
    if (Number.isFinite(delay)) timer = setTimeout(drain, Math.min(delay, 2147483647));
  };
  if (channel) channel.onmessage = () => wake();

  async function attempt(store) {
    const jobs = await store.outboxEntries();
    publish(jobs);
    if (!active() || !online()) return Infinity;
    const { ready: job, wait } = nextOutboxAttempt(jobs, clock());
    if (!job) return wait;
    try {
      assertLegacy(job);
      let binary, parts;
      if (job.mediaParts) {
        parts = await store.outboxMedia(job.id);
        if (parts.length !== job.mediaParts) throw Object.assign(new Error("The saved upload is incomplete."), { permanent: true });
        uploadingId = job.id;
        await store.updateOutbox({ ...job, state: "uploading" });
        publish(jobs.map((row) => row.id === job.id ? { ...job, state: "uploading" } : row));
        if (!sendMedia) binary = parts.map((part) => part.base64).join("");
      }
      if (!active()) return Infinity;
      const command = { ...job.command, id: job.id, room: job.room };
      let percentage = -1;
      const media = parts && sendMedia
        ? new Blob(parts.map(({ base64 }) => Uint8Array.from(atob(base64), (character) => character.charCodeAt(0))))
        : null;
      const result = media ? await sendMedia(frameMedia(command, media), stopping.signal, (loaded, total) => {
        if (!(total > 0)) return;
        const next = Math.min(100, Math.floor(loaded / total * 20) * 5);
        if (next === percentage || !active()) return;
        percentage = next;
        publish(latest.map((row) => row.id === job.id ? { ...row, progress: next } : row));
      }) : await send({ ...command, ...(binary && { binary }) }, stopping.signal);
      if (!active()) return Infinity;
      if (result?.operationId !== job.id) throw new Error("The server did not confirm this operation.");
      await store.finishOutbox(job, result.message);
      if (active()) onConfirmed(job, result.message, media || binary);
    } catch (error) {
      if (!active()) return Infinity;
      await store.updateOutbox(resolveFailure(job, error, clock()));
    } finally {
      uploadingId = undefined;
    }
    channel?.postMessage("updated");
    return 0;
  }

  function changeFailed(id, change) {
    const pending = enqueueTail.catch(() => {}).then(async () => {
      const store = await storage();
      const job = (await store.outboxEntries()).find((row) => row.id === id);
      if (!job || job.state !== "failed" || !active()) return;
      await change(store, job);
      publish(await store.outboxEntries());
      if (active()) channel?.postMessage("updated");
      wake();
    });
    enqueueTail = pending;
    return pending;
  }

  async function drain() {
    if (!active() || running) return;
    running = true;
    let delay = Infinity;
    try {
      const store = await storage();
      if (!active()) return;
      if (!online()) publish(await store.outboxEntries());
      else if (locks) {
        delay = await locks.request(`whisper-outbox:${account}`, { ifAvailable: true },
          (lock) => lock ? attempt(store) : 1500);
      } else {
        const now = clock();
        const { acquired } = await store.outboxLease(owner, now, now + 90000);
        if (!acquired) delay = 2500;
        else {
          try { delay = await attempt(store); }
          finally { await store.outboxLease(owner, clock(), 0); }
        }
      }
    } catch (error) {
      if (active()) onError(error);
      delay = online() ? 5000 : Infinity;
    } finally {
      running = false;
      const rerun = requested;
      requested = false;
      wake(rerun ? 0 : delay);
    }
  }

  return {
    wake,
    stop() {
      stopping.abort();
      clearTimeout(timer);
      channel?.close();
    },
    enqueue(entries, { restoring = false } = {}) {
      if (!active()) throw new Error("This session has ended.");
      const jobs = entries.map(({ job }) => {
        assertLegacy(job);
        order = Math.max(clock(), order + 1);
        return { ...job, queuedAt: restoring ? job.queuedAt : order, state: "pending", retryAt: 0, attempts: 0 };
      });
      jobs.forEach((job) => staging.set(job.id, job));
      publish(latest);
      const pending = enqueueTail.catch(() => {}).then(async () => {
        const store = await storage();
        const records = [];
        for (const [index, entry] of entries.entries()) {
          const chunks = await splitMedia(entry.file);
          records.push({ job: { ...jobs[index], mediaParts: chunks.length }, chunks });
        }
        if (!active()) throw new Error("This session has ended.");
        await store.enqueueOutbox(records);
        publish([...latest, ...records.map(({ job }) => job)]);
      }).finally(() => {
        jobs.forEach((job) => staging.delete(job.id));
        if (active()) {
          publish(latest);
          channel?.postMessage("updated");
          wake();
        }
      });
      enqueueTail = pending;
      return pending;
    },
    retry(id) {
      return changeFailed(id, (store, job) => store.updateOutbox({ ...job, state: "pending", retryAt: 0, attempts: 0, error: "" }));
    },
    discard(id) {
      return changeFailed(id, (store, job) => store.discardOutbox(job));
    },
  };
}
