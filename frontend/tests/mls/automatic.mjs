import assert from "node:assert/strict";
import {createRequire} from "node:module";
const backend=createRequire(new URL("../../../backend/package.json",import.meta.url));

export async function exerciseAutomatic({createPage,users,db}) {
  assert.equal(db.name,"whisper_mls_test");
  const Room=backend("./models/Room");
  const [a,b,c]=users.slice(2);
  const ids=[a,b,c].map(u=>u.user.id);
  async function login(user,token=user.token,existing) {
    const page=existing || await createPage(user);
    page.on("pageerror",e=>console.log("browser error",e.message));
    page.on("response",r=>{if(r.status()>=400 && r.status()!==404) console.log("request",r.url().split("/").pop(),r.status());});
    await page.evaluate(({owner,token})=>{
      window.stop=window.start({owner,currentToken:{current:token},locked:new Set(),automatic:true,setCounts(){},
        apiRead:async path=>{
          const response=await fetch(path,{headers:{authorization:"Bearer "+token}});
          if (!response.ok) throw Error("Directory failed");
          const dir=await response.json();
          dir.rows=dir.rows.filter(r=>r.source.startsWith("auto-test-"));
          return dir;
        },setDirectory(dir){
          window.directory=dir;
          if (dir?.runtime) {
            window.detach?.();
            window.socket?.disconnect();
            window.attach(token);
            for (const row of dir.rows) dir.runtime.room(row.name).open();
          }
        }});
      window.room=i=>window.directory?.runtime?.room(window.directory.rows.find(r=>r.source==="auto-test-"+i)?.name);
      window.ready=i=>window.room(i)?.snapshot().state==="ready";
    },{owner:user.user.id,token});
    await page.waitForFunction(()=>window.directory?.authorized);
    return page;
  }
  const pool=owner=>db.collection("mls_setup").countDocuments({owner,room:null});
  async function waitFor(predicate) {
    for (let n=0;n<150;n++) {
      if (await predicate()) return;
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    assert.fail("Timed out waiting for state");
  }
  const offline=await login(b);
  await waitFor(async()=>await pool(ids[1])===8);
  await offline.evaluate(()=>{window.stop(false);window.socket.disconnect();});
  const rooms=await Room.create([0,1].map(i=>({roomName:"auto-test-"+i,owner:ids[0],isDirect:i===0,isPrivate:true,
    requestStatus:"accepted",members:ids.slice(0,i+2)})));
  // Simulate an older build leaving a group stuck before its first Welcome.
  const groupId="mls:"+rooms[1]._id;
  await db.collection("mls_rooms").insertOne({_id:groupId,admin:ids[0],initial:ids,
    group:true,devices:ids,seq:0,epoch:1,revoked:[],admissions:[],memberSince:ids.map(id=>[id,1])});
  const owner=await login(a);
  async function ready(page) {
    try { await page.waitForFunction(()=>window.ready(0)&&window.ready(1)); }
    catch(error) {
      console.log(await page.evaluate(()=>[0,1].map(i=>{
        const v=window.room(i)?.snapshot();return [v?.state,v?.error,v?.members?.length];
      })));
      throw error;
    }
  }
  await ready(owner);
  assert.equal(await pool(ids[1]),6);
  const foreign=(await db.collection("mls_setup").findOne({owner:ids[1],room:null})).wire;
  const impersonate=await owner.evaluate(async ({token,foreign})=>
    (await fetch("/api/mls/v1/reserve",{method:"PUT",headers:{authorization:"Bearer "+token,
      "Content-Type":"application/json"},body:JSON.stringify({packages:[foreign]})})).status,{token:a.token,foreign});
  assert.equal(impersonate,400);
  assert.equal(await owner.evaluate(id=>window.room(0).compare(id,"wrong"),ids[1]),false);
  assert.equal(await owner.evaluate(id=>window.room(0).snapshot().verifiedSession.mismatch[id],ids[1]),true);
  for(const i of [0,1]) assert.equal(await owner.evaluate(i=>window.room(i).send({type:"text",text:"offline secret "+i}),i),true);
  await waitFor(async()=>await db.collection("mls_events").countDocuments({room:{$in:rooms.map(r=>"mls:"+r._id)}})===2);
  console.log("PASS legacy pending group, authenticated self-only reserve, optional mismatched comparison does not block");
  await offline.reload();
  await login(b,b.token,offline);
  await ready(offline);
  for(const i of [0,1]) await offline.waitForFunction(i=>window.room(i).snapshot().rows.some(r=>r.text==="offline secret "+i),i);
  await waitFor(async()=>await pool(ids[1])===8);
  console.log("PASS offline direct and partial group Welcome, encrypted delivery and automatic refill");
  const late=await login(c);
  await late.waitForFunction(()=>window.ready(1));
  assert.ok(!await late.evaluate(()=>window.room(1).snapshot().rows.some(r=>r.text==="offline secret 1")));
  const signIn=async user=>{
    const response=await fetch("http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=test",{
      method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({email:user.email,password:user.secret,returnSecureToken:true})});
    assert.equal(response.status,200);
    return (await response.json()).idToken;
  };
  const replacement=await login(b,await signIn(b));
  await ready(replacement);
  const oldSession=await offline.evaluate(()=>window.directory.session);
  const newSession=await replacement.evaluate(()=>window.directory.session);
  assert.notEqual(oldSession,newSession);
  for (const i of [0,1]) {
    await owner.waitForFunction(i=>window.room(i).snapshot().members.length===3+i,i);
    assert.equal(await replacement.evaluate(i=>window.room(i).snapshot().rows.length,i),0);
    assert.equal(await replacement.evaluate(i=>window.room(i).send({type:"text",text:"new device "+i}),i),true);
    await owner.waitForFunction(i=>window.room(i).snapshot().rows.some(r=>r.text==="new device "+i),i);
  }
  assert.equal(await db.collection("mls_events").countDocuments({operation:"external",
    room:{$in:rooms.map(r=>"mls:"+r._id)}}),0);
  console.log("PASS two simultaneous devices in direct and group chats without approval");
  await offline.close();
  await backend("./models/Session").updateOne({_id:oldSession},{$set:{revokedAt:new Date()}});
  await owner.evaluate(()=>{for(const i of [0,1])window.room(i).hint();});
  for(const i of [0,1]) await owner.waitForFunction(({i,id})=>!window.room(i).snapshot().members.includes(id),{i,id:ids[1]});
  await Room.updateOne({roomName:"auto-test-1"},{$pull:{members:ids[2]}});
  await owner.evaluate(()=>window.room(1).hint());
  await owner.waitForFunction(id=>!window.room(1).snapshot().members.includes(id),ids[2]);
  console.log("PASS revoked device rotated out of both rooms, former group member removed");
  await late.close();
  assert.equal(await owner.evaluate(id=>window.room(1).snapshot().members.includes(id),ids[2]),false);
  await waitFor(async()=>await db.collection("mls_rooms").countDocuments({
    _id:{$in:await owner.evaluate(()=>window.directory.rows.map(row=>row.name))},
    $expr:{$eq:["$infoEpoch","$epoch"]},info:{$exists:true}})===2);
  for (const page of [owner,replacement]) await page.evaluate(()=>{window.stop();window.socket.disconnect();});
  const fresh=await login(b,await signIn(b));
  await ready(fresh);
  for (const i of [0,1]) {
    assert.equal(await fresh.evaluate(i=>window.room(i).snapshot().rows.length,i),0);
    assert.equal(await fresh.evaluate(i=>window.room(i).send({type:"text",text:"external secret "+i}),i),true);
  }
  await owner.reload();
  await login(a,a.token,owner);
  await ready(owner);
  for (const i of [0,1]) {
    await owner.waitForFunction(i=>window.room(i).snapshot().rows.some(r=>r.text==="external secret "+i),i);
    assert.equal(await owner.evaluate(i=>window.room(i).snapshot().rows.filter(r=>r.text==="offline secret "+i).length,i),1);
  }
  for(const collection of ["mls_events","mls_rooms","mls_setup"]) {
    const raw=JSON.stringify(await db.collection(collection).find({}).toArray());
    assert.doesNotMatch(raw,/offline secret|external secret|new device |signaturePrivateKey|privatePackage/);
  }
  assert.equal(await db.collection("mls_events").countDocuments({operation:"external",room:{$in:rooms.map(r=>"mls:"+r._id)}}),2);
  console.log("PASS reinstall with prior devices offline, signed external commits and preserved original history");
  console.log("PASS previously empty package supply, late group admission without prior history");
}
