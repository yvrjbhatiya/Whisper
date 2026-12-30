import { test } from "node:test";
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { createOutbox, nextOutboxAttempt, resolveFailure } from "../src/lib/outbox.js";
import { applyCanonicalMessage, projectOutbox } from "../src/lib/messageState.js";

async function until(condition) {
  for (let i = 0; i < 100; i++) {
    if (condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("Outbox condition timed out");
}

function fixture(t) {
  const jobs = new Map(), media = new Map(), canon = new Map();
  const attempts = [];
  let connected = false, now = 100, visible = [], failDisk = false;
  const store = {
    outboxEntries: async () => structuredClone([...jobs.values()].sort((a, b) => a.queuedAt - b.queuedAt)),
    enqueueOutbox: async (entries) => {
      if (failDisk) throw new Error("Quota");
      for (const { job, chunks } of entries) if (!jobs.has(job.id)) {
        jobs.set(job.id, structuredClone(job)); media.set(job.id, chunks);
      }
    },
    outboxMedia: async (id) => media.get(id).map((base64) => ({ base64 })),
    updateOutbox: async (job) => { if (jobs.has(job.id)) jobs.set(job.id, structuredClone(job)); },
    finishOutbox: async (job, message) => { jobs.delete(job.id); media.delete(job.id); canon.set(job.id, message); },
    discardOutbox: async (job) => { jobs.delete(job.id); media.delete(job.id); },
    outboxLease: async () => ({ acquired: true }),
  };
  return {
    store, attempts, jobs, media, canon,
    visible: () => visible, connect: () => { connected = true; },
    failDisk: () => { failDisk = true; }, advance: (ms) => { now += ms; },
    start(send = async (command) => ({ operationId: command.id, message: { _id: command.id, room: command.room } }), mediaOptions = {}) {
      const outbox = createOutbox({
        account: "actor", storage: async () => store, online: () => connected, clock: () => now,
        locks: null, broadcast: null, onChange: (jobs) => { visible = jobs; }, onConfirmed() {}, onError() {},
        send: async (command, signal) => { attempts.push(command); return send(command, signal); },
        ...mediaOptions,
      });
      t.after(() => outbox.stop());
      outbox.wake();
      return outbox;
    },
  };
}

const job = (id, room = "chat", kind = "text") => ({
  id, room, command: { kind, text: id }, display: { _id: `pending-${id}`, clientMessageId: id, userId: "actor" },
});

test("legacy outbox rejects protected destinations before storage and on recovery", async t => {
  const f = fixture(t);
  const box = f.start();
  for (const room of ["mls-fixture-test","mls:room","!" + "a".repeat(43), "!old:whisper.test", "matrix:v1:room"]) {
    assert.throws(() => box.enqueue([{ job: job("new", room) }]), /different transport/);
  }
  assert.throws(() => box.enqueue([{ job: { ...job("new"), protocol: "matrix" } }]));
  assert.equal(f.jobs.size, 0);
  f.jobs.set("saved", { ...job("saved", "matrix:v1:room"), state: "pending" });
  f.connect();
  box.wake();
  await until(() => f.jobs.get("saved").state === "failed");
  assert.equal(f.attempts.length, 0);
});

test("offline text and large attachment survive restart and drain in order", async (t) => {
  const f = fixture(t);
  const before = f.start();
  const bytes = new Uint8Array(300000).map((_, i) => i % 251);
  await before.enqueue([{ job: job("one") }, { job: job("two", "chat", "attachment"), file: new Blob([bytes]) }, { job: job("three") }]);
  assert.deepEqual(f.visible().map(({ state }) => state), ["pending", "pending", "pending"]);
  assert.equal(f.attempts.length, 0);
  before.stop();
  const after = f.start();
  await until(() => f.visible().length === 3);
  f.connect();
  after.wake();
  await until(() => f.canon.size === 3);
  assert.deepEqual(f.attempts.map(({ id }) => id), ["one", "two", "three"]);
  assert.deepEqual(Buffer.from(f.attempts[1].binary, "base64"), Buffer.from(bytes));
  assert.equal(f.media.size, 0);
});

test("binary upload resumes with its original bytes and reports progress through acknowledgment", async (t) => {
  const f = fixture(t);
  const original = Buffer.alloc(200000, 29);
  const stored = f.start();
  await stored.enqueue([{ job: job("binary", "chat", "attachment"), file: new Blob([original]) }]);
  stored.stop();
  let confirmed;
  const resumed = f.start(undefined, {
    sendMedia: async (frame, signal, progress) => {
      assert.equal(frame.type, "application/octet-stream");
      assert.equal(signal.aborted, false);
      const bytes = Buffer.from(await frame.arrayBuffer());
      const end = 4 + bytes.readUInt32BE(0);
      assert.deepEqual(JSON.parse(bytes.toString("utf8", 4, end)),
        { kind: "attachment", text: "binary", id: "binary", room: "chat" });
      assert.deepEqual(bytes.subarray(end), original);
      progress(frame.size / 2, frame.size);
      assert.equal(f.visible()[0].progress, 50);
      assert.equal(f.jobs.get("binary").state, "uploading");
      progress(frame.size, frame.size);
      assert.equal(f.visible()[0].progress, 100);
      return { operationId: "binary", message: { _id: "committed", room: "chat" } };
    },
    onConfirmed: (job, message, blob) => { confirmed = { job, message, blob }; },
  });
  f.connect();
  resumed.wake();
  await until(() => confirmed);
  assert.equal(confirmed.message._id, "committed");
  assert.deepEqual(Buffer.from(await confirmed.blob.arrayBuffer()), original);
  assert.equal(f.jobs.size, 0);
  assert.equal(f.media.size, 0);
  assert.deepEqual(f.attempts, []);
});

test("a lost acknowledgement backs off, releases other rooms and retries the original ID after restart", async (t) => {
  const f = fixture(t), server = new Map();
  let disconnected = false;
  const send = async (command) => {
    if (!server.has(command.id)) server.set(command.id, { _id: command.id, room: command.room });
    if (command.id === "one" && !disconnected) {
      disconnected = true;
      throw Object.assign(new Error("connection interrupted after commit"), { code: "network" });
    }
    return { operationId: command.id, message: server.get(command.id) };
  };
  const before = f.start(send);
  await before.enqueue([{ job: job("one") }, { job: job("two") }, { job: job("other", "elsewhere") }]);
  f.connect();
  before.wake();
  await until(() => f.canon.has("other"));
  assert.deepEqual(f.attempts.map(({ id }) => id), ["one", "other"]);
  assert.ok(f.jobs.get("one").retryAt >= 850);
  before.stop();
  const after = f.start(send);
  assert.equal(nextOutboxAttempt(await f.store.outboxEntries(), 100).ready, undefined);
  f.advance(1100);
  after.wake();
  await until(() => f.canon.size === 3);
  assert.equal(server.size, 3);
  assert.deepEqual(f.attempts.map(({ id }) => id), ["one", "other", "one", "two"]);
});

test("failed commands can be retried explicitly and failed disk writes do not send", async (t) => {
  const f = fixture(t);
  let denied = true;
  const outbox = f.start(async (row) => {
    if (denied) throw Object.assign(new Error("Forbidden"), { status: 403 });
    return { operationId: row.id, message: { _id: row.id, room: row.room } };
  });
  f.connect();
  await outbox.enqueue([{ job: job("one") }]);
  await until(() => f.jobs.get("one")?.state === "failed");
  assert.equal(f.jobs.get("one").error, "Forbidden");
  denied = false;
  await outbox.retry("one");
  await until(() => f.canon.has("one"));
  f.failDisk();
  await assert.rejects(outbox.enqueue([{ job: job("two") }]), /Quota/);
  assert.equal(f.attempts.some((row) => row.id === "two"), false);
  assert.equal(resolveFailure(job("limit"), { status: 429, retryAfterMs: 10000 }, 100, () => 0).retryAt, 10100);
});

test("an acknowledgement removes a pending duplicate and never downgrades a live read receipt", () => {
  const received = { _id: "server", clientMessageId: "one", userId: "actor", text: "edited", __v: 2, readBy: ["peer"] };
  const timeline = applyCanonicalMessage([received], { ...received, text: "original", __v: 0, readBy: [], deliveredTo: ["peer"] });
  assert.equal(timeline[0].text, "edited");
  assert.deepEqual(timeline[0].readBy, ["peer"]);
  assert.deepEqual(timeline[0].deliveredTo, ["peer"]);
  assert.deepEqual(projectOutbox(timeline, [{ ...job("one"), state: "pending" }], "chat", "actor"), timeline);
});
