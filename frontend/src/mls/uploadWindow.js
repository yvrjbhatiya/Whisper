// Upload ciphertext ahead of the ordered sends. A slow PUT must never hold
// the receive loop or the MLS state lock. Only the durable outbox owns bytes.
export function uploadWindow(upload, wake) {
  const slots = new Map();
  return {
    prepare(jobs, epoch, signal) {
      const ids = new Set(jobs.map(job => job.id));
      for (const id of slots.keys()) if (!ids.has(id)) slots.delete(id);
      for (const job of jobs) {
        if (slots.size >= 2 || signal.aborted) break;
        if (!job.files || job.epoch !== epoch || slots.has(job.id)) continue;
        const slot = {done:false};
        slots.set(job.id,slot);
        const finish = error => {
          if (signal.aborted || slots.get(job.id) !== slot) return;
          slot.done = true;
          slot.error = error;
          wake();
        };
        Promise.resolve().then(()=>upload(job,signal)).then(()=>finish(),error=>finish(error || new Error("Upload failed")));
      }
    },
    ready(id) {
      const slot = slots.get(id);
      if (slot?.error) {
        slots.delete(id);
        throw slot.error;
      }
      return slot?.done === true;
    },
    forget(id) { slots.delete(id); },
    clear() { slots.clear(); },
  };
}
