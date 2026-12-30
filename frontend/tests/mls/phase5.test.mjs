import assert from "node:assert/strict";
import test from "node:test";
import {createSnapshot,openSnapshot,collectHistory} from "./recovery.js";
import {privateTimeline,historyPage} from "../../src/lib/mlsTimeline.js";
import {encryptPrivateAttachment,decryptPrivateAttachment} from "../../src/lib/privateAttachment.js";

function history() {
  let state = new Map();
  const db = {
    read:id => structuredClone(state.get(id)),
    commit(items,remove=[]) {
      remove.forEach(id => state.delete(id));
      items.forEach(record => state.set(record.id,structuredClone(record)));
    },
    finish:id => state.delete(id),
  };
  const timeline = privateTimeline({me:"alice",update() {},report() {},current:() => true});
  async function write(text,seq,id=crypto.randomUUID(),media={}) {
    const action = {type:media.file ? "media" : "text",text,version:1,...media};
    const change = await timeline.prepare(db,JSON.stringify(action),id,seq ? "bob" : "alice",Boolean(seq),seq);
    db.commit(change.records,change.remove);
    return id;
  }
  return {db,write,timeline,reopen() { state = new Map(JSON.parse(JSON.stringify([...state]))); }};
}

test("offline backlog, simultaneous sends and late duplicate acknowledgements retain relay order across pages",async () => {
  const {db,write,timeline,reopen} = history();
  const first = await write("1");
  const last = await write("125");
  for (let seq = 2; seq <= 124; seq++) await write(String(seq),seq);
  reopen();
  await timeline.confirm(db,last,125);
  await timeline.confirm(db,first,1);
  await timeline.confirm(db,first,1);
  await assert.rejects(write("duplicate",126,first));
  reopen();
  const restored = await collectHistory(db);
  assert.deepEqual(restored.map(item => Number(item.text)),Array.from({length:125},(_,i) => i+1));
  assert.equal((await historyPage(db)).rows.length,40);
});

test("late confirmed sequence between two adjacent history pages survives reload",async () => {
  const {db,write,timeline,reopen} = history();
  const pending = await write("41");
  for (let i=1;i<=82;i++) if (i !== 41) await write(String(i),i);
  await timeline.confirm(db,pending,41);
  reopen();
  const rows = await collectHistory(db);
  assert.equal(rows.length,82);
  assert.deepEqual(rows.map(row => Number(row.text)),Array.from({length:82},(_,i) => i+1));
});

test("snapshot spans the old 400-row boundary and recovers exact attachment bytes with integrity checking",async () => {
  const {db,write,reopen} = history();
  const files = new Map();
  const original = new TextEncoder().encode("synthetic media bytes");
  const types = ["image/png","image/gif","video/webm","audio/wav","application/pdf"];
  for (const [i,mimetype] of types.entries()) {
    const {ciphertext,descriptor} = await encryptPrivateAttachment(new Blob([original],{type:mimetype}));
    const file = {...JSON.parse(descriptor),id:crypto.randomUUID()};
    const media = {kind:["m.image","m.image","m.video","m.audio","m.file"][i],
      name:"private name "+i,info:{mimetype,size:original.byteLength}};
    files.set(file.id,ciphertext);
    await write("secret caption",i+1,undefined,{file,media});
  }
  for (let i=6;i<=450;i++) await write("example "+i,i);
  await write("pending");
  reopen();
  const snapshot = await createSnapshot("alice","room",await collectHistory(db));
  assert.equal(snapshot.ids.length,types.length);
  assert.ok(!snapshot.archive.includes("private name") && !snapshot.archive.includes("secret caption"));
  const rows = await openSnapshot("alice","room",snapshot.code,snapshot.archive);
  assert.equal(rows.length,450);
  for (const [i,row] of rows.slice(0,types.length).entries()) {
    const {id,...descriptor} = row.privateFile;
    assert.equal(row.media.name,"private name "+i);
    assert.equal(row.text,"secret caption");
    const ciphertext = files.get(id);
    assert.deepEqual(await decryptPrivateAttachment(ciphertext,JSON.stringify(descriptor)),original);
    const damaged = new Uint8Array(await ciphertext.arrayBuffer());
    damaged[0] ^= 1;
    await assert.rejects(decryptPrivateAttachment(new Blob([damaged]),JSON.stringify(descriptor)));
  }
});

test("backup size and attachment count limits fail without silently skipping files",async () => {
  const row = () => ({text:"caption",timestamp:123,userId:"a",privateFile:{id:crypto.randomUUID()},
    media:{info:{size:3*1024*1024}}});
  await assert.rejects(createSnapshot("a","room",Array.from({length:22},row)));
  await assert.rejects(createSnapshot("a","room",Array.from({length:401},() => ({...row(),media:{info:{size:1}}}))));
});
