import assert from "node:assert/strict";
import { build } from "esbuild";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import { privateTimeline } from "../../src/lib/mlsTimeline.js";

const records = new Map();
function queue(scope) {
  if (!records.has(scope)) records.set(scope,new Map());
  const rows = records.get(scope);
  return {
    read:async id=>structuredClone(rows.get(id)),
    save:async job=>rows.set(job.id,structuredClone(job)),
    commit:async (jobs,remove=[])=>{
      for(const id of remove) rows.delete(id);
      for(const job of jobs) rows.set(job.id,structuredClone(job));
    },
    load:async ()=>Array.from(rows.values()).filter(row=>!row.id.startsWith(":")).map(row=>structuredClone(row)),
    finish:async id=>rows.delete(id),close:async()=>{},
  };
}
async function until(check) {
  for(let i=0;i<200;i++) { if(await check()) return; await wait(50); }
  assert.fail("Timed out waiting for relay");
}

export async function exerciseClient({users,room,url,db,marker}) {
  const {outputFiles:[compiled]}=await build({absWorkingDir:process.cwd(),entryPoints:["./src/mls/device.js"],bundle:true,platform:"node",
    format:"cjs",write:false,packages:"external",define:{"import.meta.env.MODE":JSON.stringify("production")},
    plugins:[{name:"memory-store",setup(builder){
      builder.onLoad({filter:/mlsQueue\.js$/},()=>({contents:"export const openMlsQueue = globalThis.testQueue"}));
    }}]});
  const origin="https://whisper.invalid";
  const fetchLocal=globalThis.fetch;
  const previous=new Map();
  const active=[];
  const set=(key,value)=>{previous.set(key,globalThis[key]);globalThis[key]=value;};
  try {
    set("testQueue",queue);
    set("location",new URL(origin));
    set("isSecureContext",true);
    set("window",{});
    set("Worker",class {});
    set("fetch",(path,options)=>{
      assert.ok(path.startsWith(origin+"/api/mls/v1/"));
      assert.ok(!String(options.body).includes(marker));
      return fetchLocal(url+path.slice((origin+"/api/mls/v1").length),options);
    });
    const out={};
    new Function("module","require",compiled.text)(out,createRequire(new URL("../../package.json",import.meta.url)));
    const install=async user=>{
      const dir=user.dir.rows.find(row=>row.room===room);
      const controller=new AbortController();
      active.push(controller);
      const adapter=privateTimeline({me:user.user.id,names:dir.names,peerName:dir.title,current:()=>true,report(){},update(){}});
      const client=await out.exports.device({room,origin,session:user.dir.session,me:dir.device,peer:dir.peer,group:dir.group,
        signal:controller.signal,directory:{initial:dir.participants,known:dir.known,admin:dir.admin},
        getToken:async()=>user.token,adapter:{...adapter,status(){},members(){},denied(){throw Error("Access denied");},
          verificationFailed(){},invalidState(){},unsupported(){throw Error("Invalid action");}}});
      return {client,controller};
    };
    const a=await install(users[0]),b=await install(users[1]);
    a.client.online(); b.client.online();
    if (users[0].dir.rows.find(row=>row.room===room).group) {
      const recipients=[b,...await Promise.all(users.slice(2).map(install))];
      for (const peer of recipients) peer.client.online();
      // All recipients publish a package before the creator connects.
      await Promise.all(recipients.map(async peer=>assert.equal(await peer.client.setup(),false)));
      assert.equal(await a.client.setup(),true);
      await Promise.all(recipients.map(async peer=>assert.equal(await peer.client.setup(),true)));
      const id=randomUUID();
      await a.client.send(JSON.stringify({type:"text",version:1,text:marker}),id);
      await until(async()=>await db.collection("mls_events").countDocuments({room,id})===1);
      const event=await db.collection("mls_events").findOne({room,id});
      assert.ok(!JSON.stringify(event).includes(marker));
      for (const recipient of recipients) {
        recipient.client.wake();
        await until(()=>recipient.client.local(async store=>{
          const row=(await store.read(":row:"+id))?.row;
          return row?.authenticated && row.text===marker;
        }));
      }
      console.log(`PASS automatic ${users.length}-device group setup and authenticated delivery to all ${recipients.length} peers, no plaintext marker in stored event`);
      return;
    }
    const alice=await a.client.register(),bob=await b.client.register();
    await assert.rejects(a.client.verify(alice,true));
    await a.client.verify(bob,true);
    await b.client.verify(alice,false);
    a.client.offline();
    const id=randomUUID();
    await a.client.send(JSON.stringify({type:"text",version:1,text:marker}),id);
    assert.equal(await db.collection("mls_events").countDocuments({room}),0);
    a.controller.abort();
    const reopened=await install(users[0]);
    assert.equal(await reopened.client.restore(),true);
    reopened.client.online();
    await until(async()=>await db.collection("mls_events").countDocuments({room,id})===1);
    b.client.wake();
    await until(()=>b.client.local(async store=>(await store.read(":row:"+id))?.row.text===marker));
    await until(()=>reopened.client.local(async store=>(await store.load()).length===0));
    assert.equal(await db.collection("mls_events").countDocuments({room}),1);
    const stateOf=client=>client.local(store=>store.read(":state"));
    await until(async()=>await db.collection("mls_endpoints").countDocuments({room,refreshV1:true})===2);
    b.client.offline();
    const capabilities=async (user,support)=>{
      const endpoint=url+"/"+room+"/events?receipts=1"+(support ? "&refresh=1" : "");
      const response=await fetchLocal(endpoint,{headers:{Authorization:"Bearer "+user.token}});
      assert.equal(response.status,200);
      return (await response.json()).refresh;
    };
    assert.equal(await capabilities(users[1],false),undefined);
    assert.equal(await capabilities(users[0],true),undefined);
    assert.equal(await capabilities(users[1],true),true);
    const reply=randomUUID();
    await b.client.send(JSON.stringify({type:"text",version:1,text:marker+" refreshed"}),reply);
    const before=await stateOf(reopened.client);
    await reopened.client.local(async store=>store.save({...await store.read(":state"),refreshedAt:1}));
    reopened.client.wake();
    await until(async()=>(await stateOf(reopened.client)).epoch===2);
    b.client.online();
    await until(async()=>(await stateOf(b.client)).epoch===2);
    assert.deepEqual((await stateOf(reopened.client)).pins,before.pins);
    assert.deepEqual((await stateOf(reopened.client)).trust,before.trust);
    await until(async()=>await db.collection("mls_events").countDocuments({room,id:reply})===1);
    reopened.client.wake();
    await until(()=>reopened.client.local(async store=>(await store.read(":row:"+reply))?.row.text===marker+" refreshed"));
    assert.equal(await db.collection("mls_events").countDocuments({room,operation:"refresh"}),1);
    console.log("PASS automatic key refresh, stable verification and post-refresh reply");
    console.log("PASS production client adapter, verified DM, in-memory offline queue reopen, delivery, acknowledgement");
  } finally {
    active.forEach(c=>c.abort());
    for(const [k,v] of previous) globalThis[k]=v;
  }
}
