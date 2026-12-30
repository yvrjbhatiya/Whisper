import { ownReaction, projectReaction } from "../src/lib/reactionState.js";
import test from "node:test";
import assert from "node:assert/strict";
import { createActions, mergeAccount } from "../src/lib/actionState.js";

test("media transfers stay bounded and queued work resumes after rejection", async () => {
  const actions = createActions(2);
  const started = [];
  let reject;
  const first = actions.run("a", () => new Promise((_, fail) => { started.push("a"); reject = fail; }));
  const second = actions.run("b", () => { started.push("b"); return first.catch(() => {}); });
  const third = actions.run("c", () => started.push("c"));
  assert.equal(actions.run("c", assert.fail), third);
  await Promise.resolve();
  assert.deepEqual(started, ["a","b"]);
  reject(Error("offline"));
  await Promise.allSettled([first, second, third]);
  assert.deepEqual(started, ["a","b","c"]);
  assert.equal(actions.snapshot().size, 0);
});

test("actions share one promise per row and clean up after failure", async () => {
  const actions = createActions();
  const calls = [];
  const first = actions.run("one", () => { calls.push("one"); throw Error("offline"); });
  assert.equal(actions.run("one", () => calls.push("duplicate")), first);
  const second = actions.run("two", () => calls.push("two"));
  assert.equal(actions.snapshot().size, 2);
  await assert.rejects(first, /offline/);
  await second;
  assert.deepEqual(calls, ["one", "two"]);
  assert.equal(actions.snapshot().size, 0);
});

test("rapid switch changes coalesce to latest intent, independent of a second account", async () => {
  const actions = createActions();
  const saved = [];
  let release;
  const save = value => new Promise(resolve => { saved.push(value); release = resolve; });
  const work = actions.latest("typing", false, save, assert.fail);
  await Promise.resolve();
  actions.latest("typing", true, save, assert.fail);
  actions.latest("typing", false, save, assert.fail);
  assert.equal(createActions().snapshot().size, 0);
  release();
  await work;
  assert.deepEqual(saved, [false]);
});

test("an obsolete failure does not drop a queued change", async () => {
  const actions = createActions();
  const writes = [];
  const work = actions.latest("typing", false, async value => {
    writes.push(value);
    if (!value) throw Error("offline");
  }, assert.fail);
  await Promise.resolve();
  actions.latest("typing", true, assert.fail, assert.fail);
  await work;
  assert.deepEqual(writes, [false,true]);
});

test("older REST and sync responses cannot replace newer confirmed privacy values", () => {
  const before = { id:"one", profileRevision:1, privacySettings:{typing:true}, notificationSettings:{direct:true}, mutedRooms:["chat"] };
  const after = mergeAccount(before, { id:"one", profileRevision:3, privacySettings:{typing:false}, notificationSettings:{direct:false}, mutedRooms:[] }, { notificationSettings:{direct:false} });
  assert.equal(after.privacySettings.typing, false);
  assert.equal(after.notificationSettings.direct, false);
  assert.equal(after.mutedRooms, before.mutedRooms);
  assert.equal(mergeAccount(after, { ...before, profileRevision:2 }), after);
  assert.equal(mergeAccount(after, { ...before, id:"two", profileRevision:4 }), after);
  assert.equal(mergeAccount(after, { ...after, privacySettings:{typing:false} }), after);
});

test("unversioned field patches keep unrelated values", () => {
  const before = { id:"one", privacySettings:{typing:false,readReceipts:true} };
  const next = mergeAccount(before, { id:"one", privacySettings:{typing:true,readReceipts:false} }, { privacySettings:{readReceipts:false} });
  assert.deepEqual(next.privacySettings, {typing:false, readReceipts:false});
});


test("reaction projection preserves other users and never mutates canonical rows", () => {
  const row = { reactions: [{emoji:"X", userIds:["me","peer"]}] };
  const next = projectReaction(row, "me", "Y");
  assert.equal(ownReaction(row,"me"), "X");
  assert.equal(ownReaction(next,"me"), "Y");
  assert.equal(ownReaction(next,"peer"), "X");
  assert.equal(projectReaction(next,"me","Y"), next);
  assert.equal(ownReaction(projectReaction(next,"me",""),"me"), "");
});
