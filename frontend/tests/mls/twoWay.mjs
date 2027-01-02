import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import { validateFrame } from "../../../backend/mls/wire.mjs";

// Use two separate browser profiles and the real MLS relay. Neither endpoint
// compares a code or receives the other endpoint's local state from the test.
export async function exerciseTwoWay({createPage,db,pair,room,source,accept,hints,pushes}) {
  const markers = [randomUUID(),randomUUID()];
  const clients = [];
  const sends = [];
  const violations = new Set();
  const inspect = (surface,value) => {
    const bytes = Buffer.isBuffer(value) ? value : Buffer.from(JSON.stringify(value));
    if (markers.some(marker=>bytes.includes(marker))) violations.add(surface);
  };
  try {
    for (const {user,token} of pair) {
      const page = await createPage();
      clients.push(page);
      page.on("request",request=>{
        const url = new URL(request.url());
        const body = request.postDataBuffer();
        inspect("request URL",url.href);
        inspect("request headers",request.headers());
        if (body) inspect("request body",body);
        if (url.pathname === "/api/mls/v1/"+room+"/send") sends.push(body);
        if (url.pathname.startsWith("/api/messages")) violations.add("legacy API");
      });
      await page.evaluate(({owner,token,room})=>{
        window.stopSession=window.start({owner,currentToken:{current:token},locked:new Set(),setCounts(){},
          apiRead:async path=>(await fetch(path,{headers:{authorization:"Bearer "+token}})).json(),
          setDirectory(dir){
            if (!dir?.runtime) return;
            window.detach?.();
            window.socket?.disconnect();
            window.directory=dir;
            window.client=dir.runtime.room(room);
            window.client?.open();
            window.attach(token);
          }});
      },{owner:user.id,token,room});
      await page.waitForFunction(()=>window.socket?.connected);
      assert.equal(await page.evaluate(()=>!!window.client),false);
    }
    await accept();
    for (const page of clients) {
      await page.waitForFunction(()=>window.client?.snapshot().state==="ready" && window.socket.connected);
      assert.deepEqual(await page.evaluate(()=>window.client.snapshot().verifiedSession.checked),{});
    }
    for (const [i,marker] of markers.entries()) {
      const from = pair[i].user.id;
      assert.equal(await clients[i].evaluate(text=>window.client.send({type:"text",text}),marker),true);
      await clients[1-i].waitForFunction(({marker,from})=>window.client.snapshot().rows.some(row=>
        row.authenticated && row.userId===from && row.text===marker),{marker,from});
    }
    for (const page of clients) {
      await page.waitForFunction(()=>window.client.snapshot().rows.every(row=>!row.pendingState));
      assert.ok(await page.evaluate(expected=>{
        const rows=window.client.snapshot().rows;
        return rows.length===2 && rows.every((row,i)=>row.text===expected[i] && row.seq===i+1);
      },markers),"Both participants must see both messages once, in order");
    }
    const events=await db.collection("mls_events").find({room}).sort({seq:1}).toArray();
    assert.equal(events.length,2);
    assert.equal(sends.length,2);
    for (const [i,event] of events.entries()) {
      const sent=JSON.parse(sends[i]);
      assert.deepEqual(Object.keys(sent).sort(),["id","wire"]);
      assert.equal(event.sender,pair[i].user.id);
      assert.equal(event.id,sent.id);
      assert.ok(event.wire===sent.wire,"Relay must store the unchanged MLS frame");
      validateFrame("application",sent.wire,room,event.sender,sent.id);
      inspect("decoded MLS frame",Buffer.from(sent.wire,"base64"));
    }
    // The push callback runs asynchronously after the database transaction.
    const notifications=()=>pushes.filter(item=>item.room===source);
    for(let i=0;i<100 && notifications().length<2;i++) await wait(20);
    assert.equal(notifications().length,2);
    for (const {message} of notifications()) assert.deepEqual(Object.keys(message).sort(),["_id","timestamp"]);
    assert.equal(hints.filter(h=>h.event==="mls:hint" && h.body.room===room && h.body.id).length,2);
    const frames=hints.filter(h=>h.event==="direct-frame" && h.body.room===room);
    assert.equal(frames.length,2);
    for (const {recipient,body} of frames) {
      const event=events.find(item=>item.id===body.id);
      assert.ok(event);
      assert.equal(recipient,pair.find(account=>account.user.id!==event.sender).user.id);
      assert.deepEqual(body.frame,{room,id:event.id,wire:event.wire,seq:event.seq,
        sender:event.sender,_id:event.seq.toString(16).padStart(24,"0")});
    }
    inspect("Socket.IO",hints);
    inspect("push callback",pushes);
    // Scan raw BSON, including binary fields and any accidental legacy writes.
    assert.equal(db.name,"whisper_mls_test");
    for (const {name} of await db.db.listCollections({},{nameOnly:true}).toArray()) {
      if (name.startsWith("system.")) continue;
      for await (const record of db.db.collection(name).find({},{raw:true})) {
        assert.ok(Buffer.isBuffer(record));
        inspect("MongoDB "+name,record);
      }
    }
    assert.deepEqual([...violations],[]);
    console.log("PASS accepted DM, two-way authenticated delivery before code comparison, unchanged MLS frames, no text markers in requests, MongoDB, socket hints or push handoff");
  } finally {
    await Promise.all(clients.map(page=>page.context().close()));
  }
}
