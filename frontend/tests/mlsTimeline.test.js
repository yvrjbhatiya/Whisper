import assert from "node:assert/strict";
import test from "node:test";
import { mediaCaption } from "../src/lib/messageLabel.js";
import { matchesMessage } from "../src/lib/timelineView.js";
import { randomUUID } from "node:crypto";
import { privateTimeline, historyPage, withReceipts } from "../src/lib/mlsTimeline.js";
import { collectHistory, createSnapshot, openSnapshot } from "../src/mls/recovery.js";

test("receipt positions apply only to confirmed outgoing messages and retain peer identities", () => {
  const rows = [{userId:"me",seq:1},{userId:"me",seq:2},{userId:"peer",seq:3},{userId:"me",pendingState:"pending"}];
  const projected = withReceipts(rows,"me",[{user:"peer",read:1,delivered:2}]);
  assert.deepEqual(projected[0].readBy,["peer"]);
  assert.deepEqual(projected[1].deliveredTo,["peer"]);
  assert.deepEqual(projected[1].readBy,[]);
  assert.equal(projected[2],rows[2]);
  assert.equal(projected[3],rows[3]);
});

function fixture() {
  const storage = new Map();
  const updates = [];
  const counts = [];
  const labels = [];
  const db = {
    load:() => [],
    clearTimeline(index) {
      for (const key of storage.keys()) if (/^:(row|page):/.test(key)) storage.delete(key);
      db.save(index);
    },
    read:id => structuredClone(storage.get(id)),
    save:item => storage.set(item.id,structuredClone(item)),
    commit(items,remove = []) {
      remove.forEach(id => storage.delete(id));
      items.forEach(db.save);
    },
    finish:id => storage.delete(id),
  };
  const timeline = privateTimeline({me:"me",peerName:"Peer",current:() => false,
    report:count => counts.push(count),preview:label => labels.push(label),update:row => updates.push(row)});
  const prepare = (sender,action,id) => timeline.prepare(db,JSON.stringify({...action,version:1}),id,sender);
  const apply = async (sender,action,id=randomUUID()) => {
    const tx = await prepare(sender,action,id);
    db.commit(tx.records,tx.remove);
    tx.publish();
    return id;
  };
  return {db,timeline,prepare,apply,updates,counts,labels};
}

test("delete for me clears all pages, preserves session and blocks stale edits and replies", async () => {
  const {db,apply,timeline,labels,counts,updates} = fixture();
  db.save({id:":state",cursor:"unchanged"});
  const first = await apply("peer",{type:"text",text:"first"});
  for (let i=0;i<84;i++) await apply("peer",{type:"text",text:"older"});
  await assert.rejects(timeline.deleteForMe(db,async()=>{throw new Error("Offline");}));
  assert.equal((await collectHistory(db)).length,85);
  await timeline.deleteForMe(db,async()=>{});
  await timeline.unread(db);
  assert.equal(labels.at(-1).hiddenFromHome,true);
  assert.equal(counts.at(-1),0);
  assert.deepEqual((await historyPage(db)).rows,[]);
  assert.deepEqual(await collectHistory(db),[]);
  assert.equal(db.read(":state").cursor,"unchanged");
  assert.equal(db.read(":row:"+first),undefined);
  await apply("peer",{type:"edit",target:first,text:"must not reappear"});
  assert.equal(labels.at(-1).hiddenFromHome,true);
  await apply("peer",{type:"text",reply:first,text:"new"});
  assert.equal(updates.at(-1).replyTo.text,"Quoted message unavailable");
  assert.equal(labels.at(-1).text,"new");
  assert.equal(counts.at(-1),1);
  assert.equal((await historyPage(db)).rows.length,1);
});

test("unsent messages block deletion before any remote change", async () => {
  const {db,apply,timeline} = fixture();
  await apply("me",{type:"text",text:"pending"});
  let requested = false;
  await assert.rejects(timeline.deleteForMe(db,()=>{requested=true;}),{code:"pending_messages"});
  assert.equal(requested,false);
  assert.equal((await historyPage(db)).rows[0].text,"pending");
});

test("MLS sticker ID survives pending, confirmation, reaction, reply and deletion without a file or draft mutation",async () => {
  const {db,apply,updates,timeline} = fixture();
  db.save({id:":draft",text:"Sticker"});
  const id = await apply("me",{type:"sticker",stickerId:"mochi.love"});
  assert.equal(updates.at(-1).stickerId,"mochi.love");
  assert.equal(updates.at(-1).pendingState,"pending");
  assert.equal(updates.at(-1).privateFile,undefined);
  assert.equal(db.read(":draft").text,"Sticker");
  await timeline.confirm(db,id,1);
  const entries = await collectHistory(db);
  const {archive,code,ids} = await createSnapshot("me","room",entries);
  assert.deepEqual(ids,[]);
  assert.equal(archive.includes("mochi.love"),false);
  assert.equal((await openSnapshot("me","room",code,archive))[0].stickerId,"mochi.love");
  await apply("peer",{type:"reaction",target:id,emoji:"😎"});
  assert.equal(updates.at(-1).stickerId,"mochi.love");
  await apply("peer",{type:"text",reply:id,text:"Thanks!"});
  assert.equal(updates.at(-1).replyTo.text,"Sticker");
  await assert.rejects(apply("me",{type:"edit",target:id,text:"Oops"}));
  const count = updates.length;
  await apply("peer",{type:"delete",target:id});
  assert.equal(updates.length,count);
  assert.equal((await historyPage(db)).rows.find(row=>row._id === id).stickerId,"mochi.love");
  await apply("me",{type:"delete",target:id});
  assert.equal(updates.at(-1).stickerId,undefined);
  assert.equal(updates.at(-1).text,"");
});

test("MLS handles unavailable packs and rejects additional sticker fields and paths",async () => {
  const {apply,updates} = fixture();
  await apply("peer",{type:"sticker",stickerId:"another.hi"});
  assert.equal(updates.at(-1).text,"Sticker");
  for (const values of [{stickerId:"../hi"}, {url:"https://example.org"}, {text:"unexpected"}, {file:{}}]) {
    await assert.rejects(apply("peer",{type:"sticker",stickerId:"another.hi",...values}));
  }
  assert.equal(updates.length,1);
});

test("MLS plaintext is published after commit and a matching draft is cleared with the pending row", async () => {
  const {db,prepare,updates,timeline} = fixture();
  const id = randomUUID();
  db.save({id:":draft",text:"test"});
  const tx = await prepare("me",{type:"text",text:"test"},id);
  assert.equal(updates.length,0);
  assert.ok(db.read(":draft"));
  assert.equal((await historyPage(db)).rows.length,0);
  db.commit([{id,wire:"test frame"},...tx.records],tx.remove);
  tx.publish();
  assert.equal(db.read(":draft"),undefined);
  assert.equal(updates[0].pendingState,"pending");
  await timeline.confirm(db,id);
  await timeline.confirm(db,id);
  assert.equal(db.read(id),undefined);
  assert.equal(updates.length,2);
  assert.equal(updates[1]._id,id);
  assert.equal(updates[1].pendingState,undefined);
});

test("MLS text ownership, reply targets, reactions, deletion and hidden rows",async () => {
  const {db,timeline,apply,updates} = fixture();
  const target = await apply("me",{type:"text",text:"original"});
  await apply("peer",{type:"edit",target,text:"bad"});
  await apply("peer",{type:"delete",target});
  assert.equal(updates.length,1);
  await apply("me",{type:"edit",target,text:"edited"});
  await apply("peer",{type:"reaction",target,emoji:"👍"});
  await apply("me",{type:"reaction",target,emoji:"👍"});
  await apply("peer",{type:"reaction",target,emoji:""});
  assert.deepEqual(updates.at(-1).reactions,[{emoji:"👍",userIds:["me"]}]);
  assert.equal(updates.at(-1).text,"edited");
  const reply = await apply("peer",{type:"text",reply:target,text:"reply"});
  assert.equal(updates.at(-1).replyTo.id,target);
  await assert.rejects(apply("me",{type:"edit",target:reply,text:"bad"}));
  await apply("me",{type:"delete",target});
  assert.equal(updates.at(-1).text,"");
  await timeline.hide(db,reply);
  await apply("peer",{type:"edit",target:reply,text:"hidden"});
  assert.equal(db.read(":row:"+reply).row.text,"");
  assert.equal((await historyPage(db)).rows.length,1);
});

test("MLS history pages stay stable when new messages arrive and unread resets on open",async () => {
  const {db,timeline,apply,counts} = fixture();
  const ids = [];
  for (let i=0;i<81;i++) ids.push(await apply("peer",{type:"text",text:String(i)}));
  const latest = await historyPage(db);
  assert.equal(latest.rows.length,40);
  assert.equal(latest.unread,81);
  await apply("peer",{type:"text",text:"new"});
  const older = await historyPage(db,latest.older);
  const first = await historyPage(db,older.older);
  assert.deepEqual([...first.rows,...older.rows,...latest.rows].map(row => row._id),ids);
  assert.equal(first.older,-1);
  assert.equal(counts.at(-1),82);
  await timeline.opened(db);
  assert.equal(counts.at(-1),0);
  assert.equal((await historyPage(db)).unread,0);
});

test("MLS invalid events and reused transaction IDs leave history intact",async () => {
  const {apply,db} = fixture();
  const id = await apply("peer",{type:"text",text:"test"});
  await assert.rejects(apply("peer",{type:"text",text:"another"},id));
  await assert.rejects(apply("me",{type:"text",text:" "}));
  await assert.rejects(apply("me",{type:"text",text:"x".repeat(2001)}));
  await assert.rejects(apply("me",{type:"text",text:"test",reply:"wrong"}));
  assert.equal((await historyPage(db)).rows.length,1);
});

test("MLS file metadata is authenticated, documents stay files and acknowledgements release uploads", async () => {
  const {apply,db,timeline,updates} = fixture();
  const file = {id:randomUUID(),v:"v2",key:{k:"fixture"},iv:"iv",hashes:{sha256:"digest"}};
  const media = {name:"photo.png",kind:"m.file",info:{size:1024,mimetype:"image/png"}};
  const action = {type:"media",file,media,text:"caption"};
  const id = await apply("me",action);
  assert.equal(updates.at(-1).media.playable,false);
  assert.equal(updates.at(-1).pendingState,"uploading");
  db.save({id:":upload:"+id});
  await timeline.confirm(db,id);
  assert.equal(db.read(":upload:"+id),undefined);
  await apply("peer",{type:"delete",target:id});
  assert.ok(updates.at(-1).privateFile);
  await apply("me",{type:"delete",target:id});
  assert.equal(updates.at(-1).privateFile,undefined);
  assert.equal(updates.at(-1).media,undefined);
  await assert.rejects(apply("peer",{...action,file:{...file,url:"https://example.invalid/"}}));
  await assert.rejects(apply("peer",{...action,file:{...file,id:"../file"}}));
  await assert.rejects(apply("peer",{...action,media:{...media,kind:"m.video"}}));
  await assert.rejects(apply("peer",{...action,media:{...media,info:{...media.info,size:4*1024*1024}}}));
});

test("media caption edits preserve the original, survive reload, respect ownership and support clearing", async () => {
  const {apply,db,timeline,updates} = fixture();
  const url = "https://media1.giphy.com/media/Gif123/giphy.gif";
  const attachments = [["m.image","image/png"],["m.video","video/mp4"],["m.audio","audio/webm"],
    ["m.file","application/pdf"],["m.image","image/gif"],["m.sticker","image/webp"]];
  for (const action of [
    {type:"text",text:url,giphyCredit:"@artist"}, {type:"sticker",stickerId:"mochi.love"},
    ...attachments.map(([kind,mimetype])=>({type:"media",text:"source",
      file:{id:randomUUID(),v:"v2",key:{k:"fixture"},iv:"iv",hashes:{sha256:"digest"}},
      media:{name:"source",kind,info:{size:30,mimetype}}})),
  ]) {
    const target = await apply("me",action);
    await timeline.confirm(db,target);
    const original = updates.at(-1);
    assert.equal(mediaCaption(original),"");
    await apply("peer",{type:"caption",target,text:"wrong"});
    assert.equal(updates.at(-1),original);
    await apply("me",{type:"caption",target,text:"sunset"});
    const result = (await historyPage(db)).rows.find(item=>item._id===target);
    assert.equal(mediaCaption(result),"sunset");
    assert.ok(matchesMessage(result,"sunset"));
    assert.deepEqual(result.privateFile,original.privateFile);
    assert.equal(result.media?.name,original.media?.name);
    assert.equal(result.stickerId,original.stickerId);
    if (!original.media) assert.equal(result.text,original.text);
    assert.equal(result.giphyCredit,original.giphyCredit);
    await apply("me",{type:"caption",target,text:""});
    assert.equal(mediaCaption(updates.at(-1)),"");
    await apply("me",{type:"delete",target});
    assert.equal(updates.at(-1).caption,undefined);
  }
});

test("MLS stale outbox items survive a membership change without blocking the new epoch", async () => {
  const {apply,db,timeline,updates} = fixture();
  const id = await apply("me",{type:"text",text:"waiting"});
  db.save({id,wire:"previous frame"});
  await timeline.stale(db,id);
  assert.equal(updates.at(-1).pendingState,"failed");
  assert.equal(db.read(id),undefined);
  assert.equal(db.read(":blocked:"+id).wire,"previous frame");
  assert.equal((await historyPage(db)).rows[0].text,"waiting");
});

test("Home tracks outgoing confirmation, live and cached receipts, and clears ticks for incoming messages", async () => {
  const {db,apply,timeline,labels} = fixture();
  const id = await apply("me",{type:"text",text:"hello"});
  assert.equal(labels.at(-1).pendingState,"pending");
  await timeline.confirm(db,id,1);
  assert.equal(labels.at(-1).pendingState,undefined);
  assert.equal(labels.at(-1).userId,"me");
  timeline.updateReceipts([{user:"peer",delivered:1}]);
  assert.deepEqual(labels.at(-1).deliveredTo,["peer"]);
  db.save({id:":receipts",receipts:[{user:"peer",delivered:1,read:1}]});
  await timeline.unread(db);
  assert.deepEqual(labels.at(-1).readBy,["peer"]);
  const tx = await timeline.prepare(db,JSON.stringify({version:1,type:"text",text:"reply"}),randomUUID(),"peer",true,2);
  db.commit(tx.records,tx.remove);
  tx.publish();
  timeline.updateReceipts([{user:"peer",read:2}]);
  assert.equal(labels.at(-1).text,"reply");
  assert.equal(labels.at(-1).userId,undefined);
});
