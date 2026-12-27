import { test } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
import { createChatSync } from "../src/lib/chatSync.js";
import { applyMessageDelta } from "../src/lib/messageState.js";

const page = (cursor, extra = {}) => ({ rooms: [], profiles: [], removedProfiles: [], cursor, ...extra });
const message = (_id, timestamp, extra = {}) => ({ _id, timestamp, room: "chat", readBy: [], deliveredTo: [], ...extra });
const tick = "2026-12-26T00:00:00Z";

async function until(predicate) {
  for (let attempt = 0; attempt < 140; attempt++) {
    if (predicate()) return;
    await wait(10);
  }
  assert.fail("Sync never reached the expected state.");
}

function device(t, request, shared = { cursor: null, guards: {} }, { commit, online } = {}) {
  const changes = [];
  let reconciles = 0;
  let fallbackCalls = 0;
  const coordinator = createChatSync({
    storage: async () => ({ chatSyncState: async () => ({ ...shared }) }),
    scope: () => ({ room: "chat" }),
    request,
    async commit(_, state, update) {
      await commit?.(state, update);
      if (state.cursor !== shared.cursor) return false;
      shared.cursor = update.cursor;
      return true;
    },
    publish: (update) => changes.push(update),
    reconcile: async () => { reconciles++; },
    fallback: () => { fallbackCalls++; },
    online: online || (() => true),
  });
  t.after(() => coordinator.stop());
  return { coordinator, changes, shared, get reconciles() { return reconciles; }, get fallbackCalls() { return fallbackCalls; } };
}

test("two offline devices repair a prolonged gap across bounded pages, duplicate hints and a network switch", async (t) => {
  let connected = false;
  let switched = false;
  const cursors = [];
  const first = device(t, async ({ cursor }) => {
    cursors.push(cursor);
    if (cursor === "before") return page("middle", { more: true });
    if (!switched) throw Object.assign(new Error("Network changed."), { code: "network" });
    return page("latest");
  }, { cursor: "before", guards: {} }, { online: () => connected });
  first.coordinator.wake(0);
  await wait(25);
  assert.deepEqual(cursors, []);
  connected = true;
  first.coordinator.reconnect();
  first.coordinator.wake(0);
  await until(() => cursors.length === 2);
  assert.equal(first.shared.cursor, "middle");
  assert.equal(first.fallbackCalls, 0);
  switched = true;
  first.coordinator.reconnect();
  await until(() => first.shared.cursor === "latest");
  assert.deepEqual(cursors, ["before", "middle", "middle"]);
  assert.deepEqual(first.changes.map((change) => change.cursor), ["middle", "latest"]);

  const secondRequests = [];
  const second = device(t, async ({ cursor }) => {
    secondRequests.push(cursor);
    if (cursor) throw Object.assign(new Error("Expired"), { status: 409 });
    return page("latest", { reset: true });
  }, { cursor: "older", guards: {} });
  second.coordinator.wake(0);
  await until(() => second.shared.cursor === "latest");
  assert.deepEqual(secondRequests, ["older", null]);
  assert.equal(second.changes[0].reset, true);
});

test("concurrent tabs cannot publish a stale page after another tab commits a newer checkpoint", async (t) => {
  const shared = { cursor: "start", guards: {} };
  let release;
  const blocked = new Promise((resolve) => { release = resolve; });
  let started = false;
  const slow = device(t, async ({ cursor }) => {
    if (cursor === "start") {
      started = true;
      await blocked;
      return page("stale");
    }
    return page(cursor);
  }, shared);
  const fast = device(t, async () => page("newer"), shared);
  slow.coordinator.wake(0);
  await until(() => started);
  fast.coordinator.wake(0);
  await until(() => shared.cursor === "newer");
  release();
  await until(() => slow.reconciles === 1);
  assert.equal(shared.cursor, "newer");
  assert.equal(slow.changes.some((change) => change.cursor === "stale"), false);
});

test("closing during catch-up cannot commit the interrupted response", async (t) => {
  let release;
  const request = new Promise((resolve) => { release = resolve; });
  let signal;
  const closed = device(t, (_, current) => { signal = current; return request; });
  closed.coordinator.wake(0);
  await until(() => signal);
  closed.coordinator.stop();
  assert.equal(signal.aborted, true);
  release(page("after-close"));
  await wait(20);
  assert.equal(closed.shared.cursor, null);
  assert.deepEqual(closed.changes, []);
});

test("an unchanged response arriving after another tab's commit cannot publish stale data", async (t) => {
  const shared = { cursor: "start", guards: {} };
  let release;
  let started = false;
  const pending = new Promise((resolve) => { release = resolve; });
  const slow = device(t, async ({ cursor }) => {
    if (cursor !== "start") return page(cursor);
    started = true;
    return pending;
  }, shared);
  slow.coordinator.wake(0);
  await until(() => started);
  shared.cursor = "newer";
  release(page("start", { rooms: [{ name: "old" }] }));
  await until(() => slow.coordinator.ready);
  assert.equal(slow.reconciles, 1);
  assert.deepEqual(slow.changes.map((change) => change.cursor), ["newer"]);
});

test("simultaneous inserts order by timestamp and ID, and receipt-only changes do not insert uncached history", () => {
  const old = message("1", tick, { text: "Older cache" });
  const first = message("2", tick, { text: "Edited", __v: 2 });
  const second = message("3", tick);
  const stale = { ...first, text: "Original", __v: 1, readBy: ["peer"] };
  const absent = message("0", "2020-01-01T00:00:00Z");
  const changes = [{ message: second, append: true }, { message: stale, append: true }, { message: absent, append: false }];
  const result = applyMessageDelta([old, first], changes, true);
  assert.deepEqual(result.map((row) => row._id), ["1", "2", "3"]);
  assert.equal(result[1].text, "Edited");
  assert.deepEqual(result[1].readBy, ["peer"]);
  assert.deepEqual(applyMessageDelta(result, changes, true), result);
  assert.deepEqual(applyMessageDelta([old, first], changes, false).map((row) => row._id), ["1", "2"]);
});
