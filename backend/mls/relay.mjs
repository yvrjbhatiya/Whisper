import {reservePackages} from "./reserve.mjs";
import {externalJoin} from "./external.mjs";
import express from "express";
import {describePackage,checkLifetime,consumePackages} from "./keyPackages.mjs";
import limits from "./limits.js";
import { randomUUID } from "node:crypto";
import Room from "../models/Room.js";
import User from "../models/User.js";
import Session from "../models/Session.js";
import controller from "../controllers/userController.js";
import permissions from "../services/roomPermissions.js";
import { rateLimiter } from "../services/redisEphemeral.js";
import { userRoom } from "../config/socketRooms.js";
import { accountsOf, accountOf, changeRoster, reconcileRoster } from "./roster.mjs";
import { validateFrame, validId } from "./wire.mjs";
import { mountArchives } from "./archive.mjs";

const cursor = seq => seq ? seq.toString(16).padStart(24,"0") : "";
const allowed = (chat,id) => (chat?.isPrivate || chat?.isDirect) && permissions.canReadRoom(chat,id);
const fail = status => { throw Object.assign(new Error("MLS request refused"),{mlsStatus:status}); };
const route = handler => (req,res,next) => Promise.resolve(handler(req,res,next)).catch(error =>
  res.sendStatus(error.mlsStatus || (error.code === 11000 ? 409 : 503)));
const validate = (...args) => { try { validateFrame(...args); } catch { fail(400); } };
const same = (a,b) => a.length === b.length && a.every(id => b.includes(id));

export async function mountMls({db,router,io,sendPush}) {
  const rooms = db.collection("mls_rooms"), events = db.collection("mls_events");
  const endpoints = db.collection("mls_endpoints"), media = db.collection("mls_media");
  const setup = db.collection("mls_setup");
  await Promise.all([
    endpoints.createIndex({room:1,device:1},{unique:true}),
    events.createIndex({room:1,id:1},{unique:true}),
    events.createIndex({room:1,seq:1},{unique:true}),
    setup.createIndex({room:1,device:1}),
    setup.createIndex({room:1,owner:1,last:1}),
    setup.createIndex({initKey:1},{unique:true,sparse:true}),
    media.createIndex({room:1,sender:1}),
  ]);
  const transact = fn => db.getClient().withSession(session => session.withTransaction(
    () => fn(session),{readConcern:{level:"snapshot"},writeConcern:{w:"majority",j:true}}));
  const setupId = (room,kind,id) => room+":"+kind+":"+id;
  const notify = (members,room,id) => io.to(members.map(userRoom)).emit("mls:hint",{room,id});

  // Only local, enrolled sockets can be reauthenticated here. Other nodes
  // and older clients retain the normal hint + authenticated delta fetch.
  function deliver(members,enrolled,{room,id,wire,seq,sender}) {
    const namespace = io.of?.("/");
    const direct = [];
    const hint = {room,id};
    for (const {sessionId,device} of enrolled) {
      if (device === sender) continue;
      for (const sid of namespace?.adapter.rooms.get("session:"+sessionId) || []) {
        const socket = namespace.sockets.get(sid);
        if (!socket?.connected || String(socket.data.sessionId) !== sessionId) continue;
        direct.push(sid);
        void deliverLocal(socket,sessionId,accountOf(device)).catch(()=>{});
      }
    }
    const recipients = io.to(members.map(userRoom));
    (direct.length ? recipients.except(direct) : recipients).emit("mls:hint",hint);

    async function deliverLocal(socket,sessionId,owner) {
      let sent = false;
      function emit(body) {
        if (!sent && socket.connected) socket.emit("mls:hint",body);
        sent = true;
      }
      const timer = setTimeout(()=>emit(hint),1500);
      try {
        const auth = await controller.getSession(socket.handshake.auth.token,"",true);
        if (auth?.firebaseAuthenticated && String(auth.session._id) === sessionId &&
            String(auth.user._id) === owner)
          emit({...hint,frame:{room,id,wire,seq,sender,_id:cursor(seq)}});
      } finally {
        clearTimeout(timer);
        emit(hint);
      }
    }
  }

  async function endpoint(room,user,sessionId,row) {
    const _id = room+":"+sessionId;
    if (!row) {
      try {
        await endpoints.insertOne({_id,room,sessionId,device:user});
        return {device:user};
      } catch (error) {
        if (error.code !== 11000) throw error;
        row = await endpoints.findOneAndUpdate({_id},{$setOnInsert:{room,sessionId,device:user+"."+randomUUID()}},
          {upsert:true,returnDocument:"after",includeResultMetadata:false});
      }
    }
    if (accountOf(row.device) !== user) fail(403);
    return row;
  }

  router.use(rateLimiter("mls-ip",1200),route(async (req,res,next) => {
    const token = req.get("authorization")?.match(/^Bearer (\S+)$/i)?.[1];
    const auth = await controller.getSession(token,"",true);
    if (!auth) fail(401);
    if (!auth.firebaseAuthenticated) fail(403);
    req.owner = String(auth.user._id);
    req.user = auth.user;
    req.sessionId = String(auth.session._id);
    res.set("Cache-Control","no-store");
    next();
  }),rateLimiter("mls",480));

  const reserve = reservePackages({setup,endpoints,transact});
  router.put("/reserve",express.json({limit:"32kb"}),route(reserve.upload));

  router.get("/directory",route(async (req,res) => {
    const automatic = req.query.automatic==="1";
    const chats = await Room.find({members:req.owner,$or:[{isPrivate:true},{isDirect:true}]})
      .select("roomName displayName owner admins adminsOnlyMessages mutedMembers members bannedMembers requestStatus isPrivate isDirect").sort({_id:1}).lean();
    const ids = [...new Set(chats.flatMap(chat => chat.members.map(String)))];
    const roomIds = chats.map(chat => "mls:"+chat._id);
    const [users,states,records] = await Promise.all([
      User.find({_id:{$in:ids},isDeleted:{$ne:true}}).select("username blockedUsers").lean(),
      rooms.find({_id:{$in:roomIds}},{projection:{admin:1,group:1,initial:1,devices:1,revoked:1,established:1,partial:1,prepared:1,seq:1}}).toArray(),
      endpoints.find({_id:{$in:roomIds.map(room => room+":"+req.sessionId)}}).toArray(),
    ]);
    const byRoom = new Map(states.map(state => [state._id,state]));
    const bySession = new Map(records.map(record => [record._id,record]));
    const names = new Map(users.map(user => [String(user._id),user.username]));
    const blocked = new Map(users.map(user => [String(user._id),new Set((user.blockedUsers || []).map(String))]));
    const rows = [], pendingSetup = [];
    for (const chat of chats) {
      if (!allowed(chat,req.owner) || permissions.protectedDestination(chat.roomName)) continue;
      const members = chat.members.map(String).filter(id => allowed(chat,id));
      if (members.length < 2 || members.length > limits.maxMembers || members.some(id => !names.has(id) ||
          members.some(other => blocked.get(id).has(other)))) continue;
      const room = "mls:"+chat._id;
      let admin = chat.isDirect ? byRoom.get(room)?.admin || (automatic ? req.owner : members[0]) : String(chat.owner);
      if (!members.includes(admin)) continue;
      const peers = members.filter(id => id !== admin);
      const prior = byRoom.get(room);
      const targets = automatic && req.owner===admin ? peers.filter(id=>
        !prior || !prior.revoked.includes(id) && (!prior.established || !prior.devices.some(d=>accountOf(d)===id))) : [];
      const assigned = await reserve.assign(room,targets);
      const initial = [admin,...(assigned.length ? assigned : peers)];
      let state = byRoom.get(room) || await rooms.findOneAndUpdate({_id:room},{$setOnInsert:{
        initial,admin,group:!chat.isDirect,devices:initial,seq:0,epoch:1,revoked:[],admissions:[],
        memberSince:initial.map(user => [user,1]),
      }},{upsert:true,returnDocument:"after",includeResultMetadata:false});
      if (chat.isDirect) admin = state.admin;
      if (state.admin !== admin || state.group !== !chat.isDirect) continue;
      // Only uncommitted groups may narrow their first roster. Never
      // rewrite a room that has a Welcome or an encrypted event.
      if (automatic && state.group && !state.established && req.owner===admin && !state.seq) {
        const waiting=await setup.distinct("device",{room,device:{$in:peers},usedBy:{$exists:false}});
        const ready=[admin,...peers.filter(id=>waiting.includes(id))];
        if (ready.length>1 && !same(ready,state.initial) && !state.prepared) {
          const prepared=await rooms.findOneAndUpdate({_id:room,seq:0,epoch:1,established:{$ne:true},prepared:{$ne:true}},
            {$set:{prepared:true,initial:ready,devices:ready,memberSince:ready.map(user=>[user,1])}},
            {returnDocument:"after",includeResultMetadata:false});
          if (prepared) {
            state=prepared;
            io.to(members.map(userRoom)).emit("mls:directory");
          } else state=await rooms.findOne({_id:room});
        }
      }
      const {device,reserve:assignedRef} = await endpoint(room,req.owner,req.sessionId,bySession.get(room+":"+req.sessionId));
      if (state.revoked.includes(device)) continue;
      if (!state.established && state.initial.includes(device) && state.initial.every(id=>members.includes(id))) {
        // canReadRoom above excludes pending, declined and cancelled requests.
        // Accepted contacts can predate the requestedBy field.
        pendingSetup.push(room);
      }
      const known = [...new Set([...state.initial,...state.devices.map(accountOf),...members,...state.revoked.map(accountOf)])];
      const peer = state.initial.find(user => user !== req.owner);
      rows.push({room,...(automatic && {automatic:true,reserve:assignedRef,partial:state.group}),source:chat.roomName,device,admin,participants:state.initial,known,peer,
        canSend:permissions.permitsPosting(chat,req.owner),
        ...(state.group && {members}),
        group:state.group,creator:device === admin,title:chat.isDirect ? names.get(peer) : chat.displayName || chat.roomName,
        names:Object.fromEntries(known.map(id => [id,members.includes(id) ? names.get(id) : "Former member"]))});
    }
    if (automatic) await endpoints.updateMany({sessionId:req.sessionId,automatic:{$ne:true}},{$set:{automatic:true}});
    res.json({version:1,...(automatic && {reserveCount:await reserve.count(req.sessionId)}),owner:req.owner,session:req.sessionId,rows,pendingSetup});
  }));

  router.use("/:room",route(async (req,res,next) => {
    const room = req.params.room;
    if (!/^mls:[a-f0-9]{24}$/.test(room)) fail(404);
    const [state,chat,record] = await Promise.all([rooms.findOne({_id:room}),
      Room.findById(room.slice(4)).lean(),endpoints.findOne({_id:room+":"+req.sessionId})]);
    if (!state || !allowed(chat,req.owner) || !record || accountOf(record.device) !== req.owner ||
        state.revoked.includes(record.device) || chat.isDirect === state.group ||
        (state.group && String(chat.owner) !== state.admin)) fail(403);
    const sender = record.device;
    const members = chat.members.map(String).filter(id => allowed(chat,id));
    if (!state.devices.includes(sender) && !(req.method === "GET" && req.path === "/admission" ||
        req.method === "PUT" && ["/package","/external"].includes(req.path))) fail(403);
    if (await User.countDocuments({_id:{$in:members},isDeleted:{$ne:true},blockedUsers:{$nin:members}}) !== members.length) fail(403);
    req.sender = sender;
    req.mls = {room,state,chat,members,record,admissions:new Map(state.admissions)};
    next();
  }));

  async function current(req) {
    const {room,state,chat} = req.mls;
    return Boolean(await rooms.findOne({_id:room,epoch:state.epoch},{projection:{_id:1}}) &&
      await Room.exists({_id:chat._id,members:req.owner,bannedMembers:{$ne:req.owner}}));
  }
  await mountArchives({db,app:router,path:"/:room/backup/:id",media,backups:db.collection("mls_backups"),
    files:db.collection("mls_backup_files"),inspect:()=>{},allowed:(_,req)=>current(req),
    floor:(_,owner,req)=>req.mls.admissions.get(req.sender)?.epoch ?? new Map(req.mls.state.memberSince).get(owner)});

  async function liveDevices(room,devices,session) {
    const records = await endpoints.find({room,device:{$in:devices}},{session}).toArray();
    const live = records.length === devices.length && await Session.countDocuments({
      _id:{$in:records.map(r=>r.sessionId)},revokedAt:null}).session(session || null) === devices.length;
    return live ? records : null;
  }
  async function writable(req,session) {
    const {room,chat,state,members} = req.mls;
    if (!state.established || !permissions.permitsPosting(chat,req.owner)) fail(403);
    if (!((state.partial || req.mls.record.automatic) && state.group ? accountsOf(state.devices).every(id=>members.includes(id)) :
        same(accountsOf(state.devices),members))) fail(409);
    const enrolled = await liveDevices(room,state.devices,session);
    if (!enrolled) fail(409);
    return enrolled;
  }

  router.put("/:room/media/:id",express.raw({type:"application/octet-stream",limit:3145728,inflate:false}),route(async(req,res)=>{
    const {id} = req.params;
    if (!validId(id) || !Buffer.isBuffer(req.body) || !req.body.length) fail(400);
    await writable(req);
    const {room,state} = req.mls;
    if (!await current(req)) fail(409);
    const key = {_id:id,room,sender:req.sender,epoch:state.epoch};
    try { await media.insertOne({...key,bytes:req.body}); res.sendStatus(201); }
    catch(error) {
      if (error.code !== 11000) throw error;
      // An interrupted upload may already exist from before a key refresh.
      // Preserve the original epoch and access floor, never overwrite bytes.
      const previous = await media.findOne({...key,epoch:{$lte:state.epoch}},{promoteBuffers:true});
      res.sendStatus(previous?.bytes.equals(req.body) ? 200 : 409);
    }
  }));
  router.get("/:room/media/:id",route(async(req,res)=>{
    if (!validId(req.params.id)) fail(400);
    const {room,state,admissions} = req.mls;
    const floor = admissions.get(req.sender)?.epoch ?? new Map(state.memberSince).get(req.owner);
    const row = await media.findOne({_id:req.params.id,room,epoch:{$gte:floor}},{promoteBuffers:true});
    if (!row || !await current(req)) fail(404);
    res.type("application/octet-stream").send(row.bytes);
  }));

  // Only Welcome payloads include the public ratchet tree for the whole group.
  const recovery=externalJoin({rooms,setup,endpoints,events,transact,notify,fail,cursor});
  router.put("/:room/group-info",express.json({limit:"132kb"}),route(recovery.info));
  router.put("/:room/external",express.json({limit:"80kb"}),route(recovery.join));
  router.put(["/:room/welcome","/:room/change"],express.json({limit:"132kb",inflate:false}));
  router.use(express.json({limit:"80kb",inflate:false}));
  router.put("/:room/:kind",route(async(req,res)=>{
    const {kind} = req.params;
    const {room,state,chat,members} = req.mls;
    const {sender} = req;
    const {wire,id,target,operation,welcome} = req.body || {};
    const fields = Object.keys(req.body || {}).sort().join();
    if (kind === "receipt") {
      const {seq,read} = req.body || {};
      if (fields !== "read,seq" || !Number.isSafeInteger(seq) || seq <= 0 || seq > state.seq ||
          typeof read !== "boolean" || !state.established || cursor(seq) <= (req.mls.admissions.get(sender)?.cursor || "")) fail(400);
      const shareRead = read && (!chat.isDirect || req.user.privacySettings?.readReceipts !== false);
      const result = await endpoints.updateOne({room,device:sender,sessionId:req.sessionId},
        {$max:{delivered:seq,...(shareRead && {read:seq})}});
      if (result.modifiedCount) notify(members.filter(member => member !== req.owner),room);
      return res.sendStatus(200);
    }
    if (["package","welcome"].includes(kind)) {
      if (fields !== "wire" || (kind === "welcome" && sender !== state.admin)) fail(403);
      validate(kind,wire,room,sender,undefined,{recipients:state.initial.length-1});
      const key = {_id:setupId(room,kind,sender),room};
      // An addition can race the first Welcome. Keep the original cryptographic
      // roster fixed until it commits. writable() still requires the full live roster.
      if (!state.established && !state.initial.every(id=>members.includes(id))) fail(409);
      if (kind === "package") {
        const info = await describePackage(wire,sender);
        const prior = await setup.findOne({room,device:sender});
        if (prior) {
          if (prior.ref ? prior.ref !== info.ref : prior.wire !== wire) fail(409);
          return res.sendStatus(200);
        }
        checkLifetime(info);
        // Older releases did not index init keys. Do not let an old package
        // get registered under a different room during a rolling upgrade.
        if (await setup.findOne({device:sender,wire,initKey:{$exists:false}})) fail(409);
        const result = await setup.updateOne({...key,ref:info.ref},
          {$setOnInsert:{...info,wire,device:sender,identityV1:req.query.identities==="1"}},{upsert:true});
        if (!result.upsertedCount) return res.sendStatus(200);
      } else {
        const created = await transact(async session => {
          const prior = await setup.findOne(key,{session});
          if (prior) {
            if (prior.wire !== wire) fail(409);
            return false;
          }
          if (!(await rooms.updateOne({_id:room,epoch:1,initial:state.initial,established:{$ne:true}},
            {$set:{established:true,partial:state.group && req.query.automatic==="1"}},{session})).matchedCount) fail(409);
          await consumePackages(setup,session,room,state.initial.slice(1),wire,key._id,sender);
          await setup.insertOne({...key,wire},{session});
          return true;
        });
        if (!created) return res.sendStatus(200);
      }
      if (kind==="package" && state.group && !state.established && sender!==state.admin && req.query.automatic==="1")
        io.to(userRoom(state.admin)).emit("mls:directory");
      if (!state.established || !state.devices.includes(sender))
        io.to(members.map(userRoom)).emit("mls:setup",{room});
      return res.sendStatus(200);
    }
    const change = kind === "change", add = operation === "add";
    const automatic = change && req.query.automatic==="1";
    const refresh = change && operation === "refresh";
    if (refresh && target !== sender) fail(403);
    const quiet = kind === "send" && chat.isDirect && req.body.quiet === true;
    if (!validId(id) || !(change || kind === "send") || fields !== (change ?
        add ? "cursor,id,operation,target,welcome,wire" : "cursor,id,operation,target,wire" : quiet ? "id,quiet,wire" : "id,wire")) fail(400);
    const previous = await events.findOne({room,id});
    if (previous) {
      if (previous.sender !== sender || previous.wire !== wire || previous.target !== target || previous.operation !== operation) fail(409);
      return res.json({status:200,id,seq:previous.seq,duplicate:true});
    }
    if (!state.established) fail(409);
    const event = {room,id,wire,sender,seq:state.seq+1};
    const changes = {seq:event.seq};
    if (change) {
      const last = await events.findOne({room,sender:{$ne:sender}},{sort:{seq:-1}});
      if (req.body.cursor !== cursor(last?.seq)) fail(409);
      let next,removed;
      if (refresh) { next=state.devices; removed=[]; }
      else try { ({next,removed}=(automatic ? reconcileRoster : changeRoster)({devices:state.devices,actor:sender,target,operation,admin:state.admin,group:state.group})); }
      catch { fail(409); }
      validate(operation,wire,room,sender,id,{epoch:state.epoch});
      if (automatic && operation==="remove" && members.includes(accountOf(target))) fail(403);
      if (automatic) event.automatic=true;
      const admissions = new Map(state.admissions), joins = new Map(state.memberSince);
      if (add) {
        validate("welcome",welcome,room,sender);
        const user = accountOf(target);
        const record = await setup.findOne({room,device:target});
        if (!members.includes(user) || state.revoked.includes(target) || !record?.wire || record.usedBy || !await liveDevices(room,[target])) fail(409);
        event.package = record.wire;
        if (!joins.has(user)) joins.set(user,state.epoch+1);
        admissions.set(target,{wire:welcome,devices:next,epoch:state.epoch+1,cursor:cursor(event.seq)});
      }
      for (const device of removed) admissions.delete(device);
      Object.assign(event,{target,operation});
      Object.assign(changes,{devices:next,epoch:state.epoch+1,admissions:[...admissions],memberSince:[...joins],
        revoked:state.revoked.concat(removed)});
    } else {
      try { validateFrame("application",wire,room,sender,id,{epoch:state.epoch}); }
      catch { fail(state.epoch > 1 ? 409 : 400); }
    }
    let enrolled;
    await transact(async session => {
      if (!change) enrolled = await writable(req,session);
      else if (!refresh && !await liveDevices(room,[sender],session)) fail(403);
      if (automatic && operation==="revoke" && await liveDevices(room,[target],session)) fail(403);
      if (add && !await liveDevices(room,[target],session)) fail(409);
      if (refresh && (!same(accountsOf(state.devices),members) || !await liveDevices(room,state.devices,session) ||
          await endpoints.countDocuments({room,device:{$in:state.devices},refreshV1:true},{session}) !== state.devices.length)) fail(409);
      const match = {_id:chat._id,updatedAt:chat.updatedAt,members:chat.members};
      const update = { $inc:{mlsWrites:1} };
      if (operation === "remove" && members.includes(accountOf(target))) {
        const removed = chat.members.find(member => String(member) === accountOf(target));
        update.$pull = {members:removed,admins:removed};
        update.$addToSet = {removedMembers:removed};
        update.$set = {updatedAt:new Date()};
      }
      if (!(await Room.collection.updateOne(match,update,{session})).matchedCount) fail(409);
      if (change) {
        if (add) await consumePackages(setup,session,room,[target],welcome,id);
        if (!(await rooms.updateOne({_id:room,epoch:state.epoch,seq:state.seq},{$set:changes},{session})).matchedCount) fail(409);
      } else {
        const advanced = await rooms.findOneAndUpdate({_id:room,epoch:state.epoch},{$inc:{seq:1}},
          {session,returnDocument:"after",projection:{seq:1},includeResultMetadata:false});
        if (!advanced) fail(409);
        event.seq = advanced.seq;
      }
      await events.insertOne(event,{session});
    });
    if (change) notify(members,room,refresh ? undefined : id);
    else deliver(members,enrolled,event);
    if (change && add) io.to(userRoom(accountOf(target))).emit("mls:setup",{room});
    if (!change && !quiet && sendPush) {
      const message = {_id:event._id,timestamp:Date.now()};
      void Promise.resolve().then(()=>sendPush(chat,req.owner,message,enrolled.map(r=>r.sessionId))).catch(()=>{});
    }
    res.json({status:200,id,seq:event.seq});
  }));

  async function nextAction(req) {
    const {room,state,members}=req.mls;
    const {devices,admin,group,revoked,epoch}=state;
    const actor=req.sender;
    const records=await endpoints.find({room},{projection:{device:1,sessionId:1}}).toArray();
    const active=new Set((await Session.find({_id:{$in:records.map(e=>e.sessionId)},revokedAt:null})
      .select("_id").lean()).map(s=>String(s._id)));
    const live=records.filter(e=>active.has(e.sessionId)).map(e=>e.device);
    const action=(operation,target)=>{
      try { reconcileRoster({devices,actor,target,operation,group,admin}); }
      catch { return null; }
      return {operation,target,epoch};
    };
    for (const target of devices) {
      if (!members.includes(accountOf(target))) return action("remove",target);
      if (!live.includes(target)) {
        const drop=action("revoke",target);
        if (drop) return drop;
      }
    }
    const pending=live.filter(id=>!devices.includes(id) && !revoked.includes(id) && members.includes(accountOf(id)));
    if (!pending.length) return null;
    const bundles=await setup.find({room,device:{$in:pending},wire:{$exists:true},usedBy:{$exists:false}}).toArray();
    for (const row of bundles) {
      const add=action("add",row.device);
      if (add && row.pin && row.last>Math.floor(Date.now()/1000)) {
        // Only one helper needs to build a commit. A lost helper cannot
        // hold up enrollment indefinitely. The epoch CAS remains mandatory.
        const lease=await setup.updateOne({_id:row._id,usedBy:{$exists:false},
          $or:[{helper:actor},{helperUntil:{$exists:false}},{helperUntil:{$lte:Date.now()}}]},
          {$set:{helper:actor,helperUntil:Date.now()+5000}});
        if (lease.matchedCount) return {...add,pin:row.pin};
      }
    }
  }

  router.get("/:room/:kind",route(async(req,res)=>{
    const {room,state,members,admissions} = req.mls;
    const {sender} = req;
    const {kind} = req.params;
    if (kind === "admission") {
      let admission=admissions.get(sender);
      if (admission?.external) return res.json({pending:true});
      if (!admission && req.query.rejoin==="1" && await recovery.eligible(req))
        admission={info:state.info,epoch:state.epoch,devices:state.devices};
      if (!admission || req.query.automatic!=="1") return res.json(admission || {pending:true});
      const keys=await setup.find({room,device:{$in:admission.devices}}).toArray();
      const pins={};
      for (const k of keys) pins[k.device]=k.pin || (await describePackage(k.wire,k.device)).pin;
      return res.json({...admission,pins});
    }
    if (kind === "events") {
      const after = req.query.after ?? "";
      if (typeof after !== "string" || (after && !/^[a-f0-9]{24}$/.test(after))) fail(400);
      if (after < (admissions.get(sender)?.cursor || "")) fail(403);
      const seq = after ? parseInt(after,16) : 0;
      if (!Number.isSafeInteger(seq) || seq > state.seq) fail(400);
      const rows = await events.find({room,sender:{$ne:sender},seq:{$gt:seq,$lte:state.seq}}).sort({seq:1}).limit(40).toArray();
      const page = rows.map(row=>({...row,_id:cursor(row.seq)}));
      if (req.query.receipts !== "1") return res.json(page);
      const peers = state.devices.filter(id=>accountOf(id)!==req.owner && members.includes(accountOf(id)));
      const positions = await endpoints.find({room,device:{$in:peers},delivered:{$gt:0}},
        {projection:{device:1,delivered:1,read:1}}).toArray();
      const floor = parseInt(admissions.get(sender)?.cursor || "0",16);
      const receipts = positions.filter(item=>item.delivered > floor).map(item=>({
        user:accountOf(item.device), delivered:item.delivered, read:item.read > floor ? item.read : 0,
      }));
      // Advertise refresh support only after every enrolled endpoint has
      // synced with a client that understands a self-update Commit.
      const supports = req.query.refresh === "1";
      if (Boolean(req.mls.record.refreshV1) !== supports)
        await endpoints.updateOne({_id:req.mls.record._id},{$set:{refreshV1:supports}});
      const refresh = supports && same(accountsOf(state.devices),members) &&
        await endpoints.countDocuments({room,device:{$in:state.devices},refreshV1:true}) === state.devices.length;
      const action = req.query.automatic==="1" && rows.length<40 && await nextAction(req);
      return res.json({page,receipts,...(req.query.automatic==="1" && state.infoEpoch!==state.epoch && {publish:state.epoch}),...(refresh && {refresh:true}),...(action && {action})});
    }
    const eligible = target => {
      if (state.revoked.includes(target) || !members.includes(accountOf(target))) return false;
      try { (req.query.automatic==="1" ? reconcileRoster : changeRoster)({devices:state.devices,actor:sender,target,operation:"add",admin:state.admin,group:state.group}); return true; }
      catch { return false; }
    };
    if (kind === "identities") {
      if (!state.initial.includes(sender)) fail(403);
      const devices=state.initial.filter(id=>id!==sender && (state.established || members.includes(id) && !state.revoked.includes(id)));
      const records=await setup.find({room,device:{$in:devices}}).toArray();
      const pins={};
      for (const row of records)
        pins[row.device]=row.pin || (await describePackage(row.wire,row.device)).pin;
      return res.json({pins});
    }
    if (kind === "packages") {
      if (!state.group || sender !== state.admin) fail(403);
      if (state.established) return res.json({packages:{}});
      const peers = state.initial.filter(id=>id !== sender && state.devices.includes(id) &&
        members.includes(id) && !state.revoked.includes(id));
      const rows = await setup.find({usedBy:{$exists:false},room,device:{$in:peers}},
        {projection:{device:1,wire:1}}).toArray();
      return res.json({packages:Object.fromEntries(rows.map(row=>[row.device,row.wire]))});
    }
    if (kind === "candidates") {
      const list = await setup.distinct("device",{room});
      return res.json({candidates:list.filter(eligible)});
    }
    if (!["welcome","package"].includes(kind)) fail(404);
    const who = kind === "welcome" ? state.admin : req.query.member || state.initial.find(user=>user!==sender);
    if (typeof who !== "string" || who === sender || kind==="package" && state.revoked.includes(who) ||
        (kind === "welcome" && !state.initial.includes(sender)) ||
        (kind==="package" && !state.devices.includes(who) && !eligible(who))) fail(403);
    // Compatibility for original build 39 recipients only. A historical
    // identity is never available to the creator or usable for another Add.
    if (kind==="package" && sender!==state.admin && state.initial.includes(who) && state.devices.includes(who)) {
      if (!state.initial.includes(sender) || !members.includes(who) || !members.includes(sender)) fail(403);
      const own = await setup.findOne({room,device:sender},{projection:{identityV1:1}});
      if (!own || own.identityV1) fail(403);
      const record = await setup.findOne({room,device:who});
      const publicWire = record?.usedBy ? record.publicIdentity : record?.wire;
      if (!publicWire) fail(404);
      return res.json({wire:publicWire});
    }
    if (kind==="package" && !state.established && sender!==state.admin) fail(403);
    const entry = await setup.findOne(kind==="package" ? {room,device:who} : {_id:setupId(room,kind,who)});
    if (!entry?.wire || entry.usedBy || (kind==="package" && state.established && state.devices.includes(who))) fail(404);
    res.json({wire:entry.wire});
  }));
}
