import test from "node:test";
import assert from "node:assert/strict";
import {changeRoster} from "./roster.js";
import {createSnapshot,openSnapshot,collectHistory} from "./recovery.js";
import {privateTimeline} from "../../src/lib/mlsTimeline.js";

const admin = "a".repeat(24), bob = "b".repeat(24), guest = "c".repeat(24);
const linked = bob+"."+crypto.randomUUID();
const change = (actor,operation,target,devices=[admin,bob],group=true) =>
  changeRoster({devices,actor,operation,target,admin,group});

test("DM membership is fixed, existing participants must approve their own devices",() => {
  assert.throws(() => change(admin,"add",guest,undefined,false));
  assert.throws(() => change(admin,"add",linked));
  assert.throws(() => change(bob,"add",guest));
  assert.throws(() => change(guest,"add",guest));
  const {next} = change(bob,"add",linked,undefined,false);
  assert.throws(() => change(bob,"add",linked,next));
  assert.throws(() => change(admin,"revoke",linked,next));
  assert.deepEqual(change(bob,"revoke",linked,next,false).next,[admin,bob]);
  assert.throws(() => change(bob,"revoke",admin,next));
});

test("only the admin adds participants, removal covers all linked devices",() => {
  const before = [admin,bob,linked];
  const {next} = change(admin,"add",guest,before);
  assert.throws(() => change(guest,"remove",bob,next));
  assert.throws(() => change(admin,"remove",bob,before));
  assert.deepEqual(change(admin,"remove",linked,next),{next:[admin,guest],removed:[bob,linked]});
});

test("verified replacement can retire the original admin device and manage the group",() => {
  const replacement = admin+"."+crypto.randomUUID();
  const {next} = change(admin,"add",replacement);
  const remaining = change(replacement,"revoke",admin,next).next;
  assert.throws(() => change(admin,"add",guest,remaining));
  assert.deepEqual(change(replacement,"add",guest,remaining).next,[bob,replacement,guest]);
});

test("snapshot is scoped to its owner, id and room, and rejects damage or the wrong recovery secret",async () => {
  const rows = [{userId:bob,timestamp:Date.now(),text:"local private marker"}];
  const {archive,code} = await createSnapshot(bob,"room",rows);
  assert.ok(!archive.includes(rows[0].text) && !archive.includes(code.split(".")[1]));
  assert.deepEqual(await openSnapshot(bob,"room",code,archive),rows);
  await assert.rejects(openSnapshot(admin,"room",code,archive));
  await assert.rejects(openSnapshot(bob,"other",code,archive));
  await assert.rejects(openSnapshot(bob,"room",crypto.randomUUID()+code.slice(36),archive));
  await assert.rejects(openSnapshot(bob,"room",code.slice(0,37)+"A".repeat(43),archive));
  const parts = archive.split(".");
  parts[3] = (parts[3][0] === "A" ? "B" : "A")+parts[3].slice(1);
  await assert.rejects(openSnapshot(bob,"room",code,parts.join(".")));
});

test("recovery collects only confirmed row fields and excludes unsent, hidden and deleted messages",async () => {
  const rows = [{},{pendingState:"pending"},{pendingState:"failed"},{deleted:true},{hidden:true}];
  const message = {userId:admin,timestamp:123,text:"caption"};
  const db = {read:id => id === ":history" ? {ids:rows.map((_,i) => i),page:0} :
    {row:{...message,...rows[id.slice(5)],metadata:{key:"excluded"}}}};
  assert.deepEqual(await collectHistory(db),[message]);
});

test("a second device's sent message is confirmed and does not clear drafts or increment unread",async () => {
  const timeline = privateTimeline({me:bob,current:() => false});
  const change = await timeline.prepare({read:id => id === ":draft" ? {text:"draft"} : undefined},
    JSON.stringify({type:"text",text:"draft",version:1}),crypto.randomUUID(),bob,true);
  assert.equal(change.records.find(item => item.row).row.pendingState,undefined);
  assert.equal(change.records.find(item => item.id === ":history").unread,0);
  assert.equal(change.remove?.length || 0,0);
});
