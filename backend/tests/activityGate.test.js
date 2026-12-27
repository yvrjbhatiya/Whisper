const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { test } = require("node:test");
const gate = require("../config/activityGate");

test("an HTTP disconnect while cleanup holds the gate does not block the next cleanup", { timeout: 1000 }, async () => {
  let unlock;
  const first = gate.runExclusive(() => new Promise((resolve) => { unlock = resolve; }));
  await new Promise(setImmediate);
  const res = new EventEmitter();
  let entered = false;
  const waiting = gate.enterHttp(res, () => { entered = true; });
  res.destroyed = true;
  res.emit("close");
  unlock();
  await first;
  await waiting;
  assert.equal(entered, false);
  assert.equal(await gate.runExclusive(() => "admitted"), "admitted");
});

test("an admitted request releases its gate on completion and removes both listeners", { timeout: 1000 }, async () => {
  const res = new EventEmitter();
  await gate.enterHttp(res, () => {});
  let exclusiveStarted = false;
  const cleanup = gate.runExclusive(() => { exclusiveStarted = true; });
  await new Promise(setImmediate);
  assert.equal(exclusiveStarted, false);
  res.emit("finish");
  res.emit("close");
  await cleanup;
  assert.equal(exclusiveStarted, true);
  assert.equal(res.listenerCount("close"), 0);
  assert.equal(res.listenerCount("finish"), 0);
});
