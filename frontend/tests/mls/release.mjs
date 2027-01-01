import assert from "node:assert/strict";
import { randomBytes,randomUUID } from "node:crypto";
import { once } from "node:events";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { testAuth } from "./firebase.mjs";
import { exerciseClient } from "./releaseClient.mjs";
import { encryptPrivateAttachment, decryptPrivateAttachment } from "../../src/lib/privateAttachment.js";
import { pack,suiteName,text,utf8,identity } from "../../src/mls/wire.js";
import { createApplicationMessage, createCommit, createGroup, defaultCredentialTypes, defaultProposalTypes, generateKeyPackage,
  getCiphersuiteImpl, getGroupMembers, joinGroup, processKeyPackage, processMessage, protocolVersions, wireformats } from "ts-mls";

process.chdir(fileURLToPath(new URL("../../",import.meta.url)));
const backend = createRequire(new URL("../../../backend/package.json",import.meta.url));
const users = ["Alice","Bob","Charlie"].map(username=>({user:{username,id:randomBytes(12).toString("hex")},firebaseUid:randomUUID()}));
const auth = await testAuth(users,{replica:true});
let server, transport;
try {
  const {mountMls} = await import("../../../backend/mls/relay.mjs");
  const Room = backend("./models/Room"), mongoose = backend("mongoose"), db = mongoose.connection;
  assert.equal(db.name,"whisper_mls_test");
  const policy = backend("./mls/policy");
  process.env.WHISPER_MLS_MODE="required";
  assert.equal(await policy.initialize(db),"required");
  const ids = users.map(u=>u.user.id);
  const controller = backend("./controllers/roomController");
  const User = backend("./models/User");
  async function deleteForMe(chat) {
    const params = {roomName:chat.roomName};
    await controller.deleteChatForMe({app,params,user:await User.findById(ids[1])},
      {json:result=>assert.equal(result.success,true)});
    const [mine] = await controller.readRooms(await User.findById(ids[1]),[chat.roomName]);
    const [peer] = await controller.readRooms(await User.findById(ids[0]),[chat.roomName]);
    assert.equal(mine.name,chat.roomName);
    assert.equal(mine.historyCleared,true);
    assert.equal(peer.historyCleared,false);
    if (chat.isDirect) {
      assert.equal(String(mine.peerId),ids[0]);
      assert.equal((await Room.findById(chat._id)).requestStatus,"accepted");
    } else assert.deepEqual(mine.memberIds,ids);
  }
  const chats = await Room.create([2,3].map(count=>({roomName:"synthetic-"+count,owner:ids[0],
    isPrivate:true,isDirect:count===2,members:ids.slice(0,count)})));
  assert.equal(backend("./services/roomPermissions").canSendToRoom(chats[0],ids[0]),false);
  const app=backend("express")(), hints=[];
  await mountMls({db,router:app,io:{to:targets=>({emit:(event,body)=>{
    hints.push({event,body});
    transport?.to(targets).emit(event,body);
  }})}});
  server=app.listen(0,"127.0.0.1");
  await once(server,"listening");
  const call=(i,path,body)=>fetch("http://127.0.0.1:"+server.address().port+"/"+path,{
    method:body?"PUT":"GET",headers:{Authorization:"Bearer "+users[i].token,
      "Content-Type":body instanceof Blob ? "application/octet-stream":"application/json"},
    body:body instanceof Blob ? body : JSON.stringify(body)});
  assert.equal((await call(0,"directory")).status,401);
  for (const [i,user] of users.entries()) {
    const login=await fetch("http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=test",{
      method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({email:user.email,password:user.secret,returnSecureToken:true})});
    assert.equal(login.status,200);
    user.token=(await login.json()).idToken;
    const dir=await call(i,"directory");
    assert.equal(dir.status,200);
    user.dir=await dir.json();
    assert.equal(user.dir.rows.length,i===2?1:2);
  }
  const push = backend("./controllers/userController").registerPushToken;
  const token = randomBytes(48).toString("hex");
  const registration = {body:{token},user:{_id:new mongoose.Types.ObjectId(ids[0])},
    authSession:{_id:new mongoose.Types.ObjectId(users[0].dir.session)}};
  for (let i=0;i<2;i++) await push(registration,{json:result=>assert.equal(result.success,true)});
  assert.equal(await backend("./models/DeviceToken").countDocuments({token,sessionId:users[0].dir.session}),1);
  console.log("PASS Android token registration and repeat binding");
  const marker="synthetic-private-"+randomUUID();
  const cipherSuite=await getCiphersuiteImpl(suiteName);
  for(const [index,chat] of chats.entries()){
    const room="mls:"+chat._id;
    const path=room+"/";
    const participants=ids.slice(0,index+2);
    if (!index) assert.equal((await call(2,path+"events")).status,403);
    assert.equal((await call(0,path+"send",{text:marker})).status,400);
    const pairs=await Promise.all(participants.map(id=>generateKeyPackage({cipherSuite,
      credential:{credentialType:defaultCredentialTypes.basic,identity:utf8(id)}})));
    const context={cipherSuite,authService:{batchSize:12,async validateCredentialBatch(batches){
      return batches.flat().every(leaf=>pairs.some(({publicPackage:{leafNode}})=>identity(leafNode)===identity(leaf) &&
        Buffer.from(leafNode.signaturePublicKey).equals(leaf.signaturePublicKey)))?{kind:"ok"}:{kind:"error",error:"Unknown key"};
    }}};
    for(const [i,pair] of pairs.entries()){
      const wire=pack({version:protocolVersions.mls10,wireformat:wireformats.mls_key_package,keyPackage:pair.publicPackage});
      assert.ok((await call(i,path+"package",{wire})).ok);
      if(i) assert.equal((await (await call(0,path+"package?member="+participants[i])).json()).wire,wire);
    }
    const initial=await createGroup({context,groupId:utf8(room),keyPackage:pairs[0].publicPackage,privateKeyPackage:pairs[0].privatePackage});
    const extraProposals=await Promise.all(pairs.slice(1).map(p=>processKeyPackage({context,state:initial,keyPackage:p.publicPackage})));
    const added=await createCommit({context,state:initial,extraProposals,ratchetTreeExtension:true});
    const welcome=pack(added.welcome);
    assert.equal((await call(1,path+"welcome",{wire:welcome})).status,403);
    assert.equal((await call(0,path+"welcome",{wire:welcome})).status,200);
    assert.equal((await (await call(1,path+"welcome")).json()).wire,welcome);
    const bob=await joinGroup({context,keyPackage:pairs[1].publicPackage,privateKeys:pairs[1].privatePackage,welcome:structuredClone(added.welcome.welcome)});
    const file=randomUUID();
    const {ciphertext,descriptor}=await encryptPrivateAttachment(new Blob([marker]));
    assert.equal((await call(0,path+"media/"+file,ciphertext)).status,201);
    const id=randomUUID();
    const message=await createApplicationMessage({context,state:added.newState,authenticatedData:utf8(id),
      message:utf8(JSON.stringify({file,descriptor,caption:marker}))});
    const operation={id,wire:pack(message.message)};
    const send=await call(0,path+"send",operation);
    assert.equal(send.status,200);
    assert.equal((await (await call(0,path+"send",operation)).json()).duplicate,true);
    const page=await (await call(1,path+"events?after=")).json();
    assert.equal(page.length,1);
    assert.equal(page[0].wire,operation.wire);
    assert.equal((await (await call(1,path+"events?after="+page[0]._id)).json()).length,0);
    const receipt = {seq:1,read:true};
    assert.equal((await call(1,path+"receipt",{...receipt,seq:2})).status,400);
    if (!index) {
      assert.equal((await call(2,path+"receipt",receipt)).status,403);
      await backend("./models/User").updateOne({_id:ids[1]},{$set:{"privacySettings.readReceipts":false}});
    }
    assert.equal((await call(1,path+"receipt",receipt)).status,200);
    const resultPage=await (await call(0,path+"events?receipts=1")).json();
    assert.deepEqual(resultPage.receipts,[{user:ids[1],delivered:1,read:index ? 1 : 0}]);
    if (index) await backend("./models/User").updateOne({_id:ids[1]},{$set:{"privacySettings.readReceipts":true}});
    const authorized=await processMessage({context,state:bob,message:structuredClone(message.message)});
    const opened=JSON.parse(text(authorized.message));
    assert.equal(opened.caption,marker);
    const download=await call(1,path+"media/"+file);
    assert.equal(text(await decryptPrivateAttachment(await download.blob(),opened.descriptor)),marker);
    if(index){
      const removed=getGroupMembers(message.newState).map(identity).indexOf(ids[2]);
      const changeId=randomUUID();
      const change=await createCommit({context,state:message.newState,authenticatedData:utf8(changeId),
        extraProposals:[{proposalType:defaultProposalTypes.remove,remove:{removed}}]});
      const result=await call(0,path+"change",{operation:"remove",target:ids[2],id:changeId,wire:pack(change.commit),cursor:""});
      assert.equal(result.status,200);
      assert.equal((await call(2,path+"events")).status,403);
      assert.equal((await call(2,path+"media/"+file)).status,403);
      assert.equal((await Room.findById(chat._id)).members.length,2);
    }
  }
  const another=await Room.create({roomName:"synthetic-client",members:ids.slice(0,2),isPrivate:true,isDirect:true});
  for(const i of [0,1]) users[i].dir=await (await call(i,"directory")).json();
  await exerciseClient({users,room:"mls:"+another._id,url:"http://127.0.0.1:"+server.address().port,db,marker});
  const group=await Room.create({roomName:"synthetic-auto-group",owner:ids[0],members:ids,isPrivate:true,isDirect:false});
  for(const [i,user] of users.entries()) user.dir=await (await call(i,"directory")).json();
  await exerciseClient({users,room:"mls:"+group._id,url:"http://127.0.0.1:"+server.address().port,db,marker});
  await deleteForMe(group);
  console.log("PASS per-user group deletion retains group membership and search entry");
  if (process.argv.includes("--browser")) {
    const {exerciseBrowser}=await import("./releaseBrowser.mjs");
    const {userRoom}=backend("./config/socketRooms");
    transport=new (backend("socket.io").Server)(server);
    transport.use((socket,next)=>{
      const account=users.find(user=>user.token && user.token===socket.handshake.auth.token);
      if(!account) return next(new Error("Authentication required"));
      socket.data.id=account.user.id;
      next();
    });
    transport.on("connection",socket=>socket.join(userRoom(socket.data.id)));
    const chat=await Room.create({roomName:"synthetic-browser",members:ids.slice(0,2),isPrivate:true,isDirect:true,
      requestStatus:"pending",requestedBy:ids[0]});
    app.set("io",transport);
    const accept=async()=>{
      await backend("./controllers/roomController").respondToMessageRequest({
        app,params:{action:"accept",roomName:chat.roomName},user:{_id:ids[1]},
      },{json:data=>assert.equal(data.status,"accepted")});
      const directory=await (await call(1,"directory")).json();
      assert.ok(directory.pendingSetup.includes("mls:"+chat._id));
    };
    await exerciseBrowser({users,room:"mls:"+chat._id,url:"http://127.0.0.1:"+server.address().port,db,accept,clearSource:()=>deleteForMe(chat)});
  }
  for(const collection of ["mls_rooms","mls_events","mls_setup","mls_media"]){
    const records=await db.collection(collection).find({},{promoteBuffers:true}).toArray();
    assert.ok(records.length);
    assert.ok(!JSON.stringify(records).includes(marker));
    for(const record of records) if(record.bytes) assert.ok(!record.bytes.includes(marker));
  }
  assert.ok(hints.length && !JSON.stringify(hints).includes(marker));
  process.env.WHISPER_MLS_MODE="off";
  assert.equal(await policy.initialize(db),"frozen");
  assert.equal(backend("./services/roomPermissions").canSendToRoom(chats[0],ids[0]),false);
  console.log("PASS production MLS routes: Firebase emulator, replica set, DM, group, rejection, ciphertext, blobs, retries, cursors, removal, rollback");
} finally {
  transport?.close();
  server?.close();
  await auth.close();
}
