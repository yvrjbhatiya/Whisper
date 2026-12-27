import { compareHistory, mergeHistory } from "./historyWindow.js";

const same = (a, b) => String(a) === String(b);
const combine = (a, b) => [...new Set([...(a || []), ...(b || [])].map(String))];

export function mergeCanonicalMessage(current, received) {
  if (!current) return received;
  const newest = (current.deleted && !received.deleted) || (current.__v ?? 0) > (received.__v ?? 0) ? current : received;
  return { ...newest, readBy: combine(current.readBy, received.readBy), deliveredTo: combine(current.deliveredTo, received.deliveredTo) };
}

export function applyCanonicalMessage(timeline, received) {
  const index = timeline.findIndex((row) => same(row._id, received._id));
  if (index >= 0) return timeline.map((row, position) => position === index ? mergeCanonicalMessage(row, received) : row);
  const last = timeline.at(-1);
  return !last || compareHistory(last, received) <= 0 ? [...timeline, received] : mergeHistory(timeline, [received]);
}

export function applyMessageDelta(timeline, changes, canAppend) {
  if (!changes.length) return timeline;
  const byId = new Map(changes.map((entry) => [String(entry.message._id), entry]));
  const updated = timeline.map((current) => {
    const key = String(current._id);
    const change = byId.get(key);
    if (!change) return current;
    byId.delete(key);
    return mergeCanonicalMessage(current, change.message);
  });
  const added = canAppend ? [...byId.values()].filter((entry) => entry.append).map((entry) => entry.message) : [];
  return added.length ? mergeHistory(updated, added) : updated;
}

export function projectOutbox(timeline, jobs, room, viewer) {
  const roomJobs = jobs.filter((job) => job.room === room);
  if (!roomJobs.length) return timeline;
  const mutations = new Map();
  const pending = [];
  const confirmed = new Set(timeline.filter((row) => same(row.userId, viewer)).map((row) => row.clientMessageId));
  for (const job of roomJobs) {
    const { kind, targetId, text } = job.command;
    const state = { outboxId: job.id, pendingState: job.state, pendingError: job.error || "", uploadProgress: job.progress };
    if (["edit", "hide", "delete"].includes(kind)) {
      if (mutations.get(targetId)?.pendingState === "failed") continue;
      const change = job.state === "failed" ? {} : kind === "edit" ? { text, edited: true } : { deleted: true, deletedByUserId: viewer };
      mutations.set(targetId, { ...change, ...state });
    } else if (!confirmed.has(job.id)) pending.push({ ...job.display, ...state });
  }
  return [
    ...timeline.map((row) => {
      const mutation = mutations.get(String(row._id));
      return mutation ? { ...row, ...mutation } : row;
    }),
    ...pending,
  ];
}
