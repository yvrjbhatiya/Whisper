import { accountOf, accountsOf, changeRoster } from "../../../frontend/tests/mls/roster.js";
import { mountArchives } from "./mlsArchive.mjs";
import assert from "node:assert/strict";
import { openStore, cursorOf } from "./mlsStore.mjs";
import { createServer } from "node:http";
import { once } from "node:events";
import express from "express";
import mongoose from "mongoose";
import { Server } from "socket.io";
import Room from "../../models/Room.js";
import User from "../../models/User.js";
import permissions from "../../services/roomPermissions.js";
import controller from "../../controllers/userController.js";

export async function relay(users, validate, inspect, { port = 0, group = false, invitees = [], resume } = {}) {
  const db = mongoose.connection;
  assert.equal(process.env.NODE_ENV, "test");
  assert.equal(db.host, "127.0.0.1");
  assert.equal(db.name, "whisper_mls_test");
  const [alice, bob] = users;
  const initial = group ? [...users] : [alice,bob];
  assert.ok(!group || (initial.length >= 3 && initial.length <= 8));
  assert.equal(initial.length,new Set(initial).size);
  const known = [...initial,...(group ? invitees : [])];
  assert.ok(new Set(known).size === known.length && known.length <= 8);
  const store = await openStore(db,{initial,known,group,resume});
  const {room,events,state} = store;
  let revoked = new Set(state.revoked), admissions = new Map(state.admissions);
  let memberSince = new Map(state.memberSince);
  let {devices,epoch} = state;
  let members = accountsOf(devices), tail = Promise.resolve();
  async function endpoint(user,session) {
    const id = await store.endpoint(user,session);
    return revoked.has(id) ? null : id;
  }
  function serialize(task) {
    const result = tail.then(task);
    tail = result.catch(() => {});
    return result;
  }
  const media = db.collection("mls_probe_media");
  const backups = db.collection("mls_probe_backups");
  const setup = db.collection("mls_probe_setup");
  const setupId = (kind,device) => room+":"+kind+":"+device;
  const app = express();
  const host = createServer(app);
  const io = new Server(host, { path:"/mls-socket", transports:["websocket"], maxHttpBufferSize:40000, serveClient:false });
  const peer = id => id === alice ? bob : alice;
  let dropAck = false;
  app.use("/probe", (req,res,next) => {
    if (req.headers.origin === "https://localhost") {
      res.set("Access-Control-Allow-Origin","https://localhost");
      res.set("Access-Control-Allow-Headers","Authorization,Content-Type");
      res.set("Access-Control-Allow-Methods","GET,PUT,DELETE");
      if (req.method === "OPTIONS") return res.sendStatus(204);
    }
    next();
  });

  async function allowed(id,write = false) {
    if (!id || !devices.includes(id) || !members.includes(accountOf(id))) return false;
    const [chat,live] = await Promise.all([Room.findOne({roomName:room}).lean(),store.live()]);
    if (!live) return false;
    if (!chat?.isPrivate || chat.isDirect === group || chat.members.length !== members.length ||
        (write && !permissions.permitsPosting(chat,accountOf(id))) ||
        !members.every(member => permissions.canReadRoom(chat,member))) return false;
    return await User.countDocuments({ _id:{ $in:members }, isDeleted:{$ne:true},
      blockedUsers:{$nin:members} }) === members.length;
  }

  function notify(sender, id) {
    io.to(devices.filter(id => id !== sender)).emit("probe:available", id);
  }

  app.use("/probe", async (req, res, next) => {
    inspect("api", [req.originalUrl, req.body]);
    res.set("Cache-Control","no-store");
    try {
      const account = await controller.getSession(req.get("authorization")?.match(/^Bearer (\S+)$/i)?.[1], "", true);
      if (!account) return res.sendStatus(401);
      if (!account.firebaseAuthenticated) return res.sendStatus(403);
      req.owner = String(account.user._id);
      req.sessionId = String(account.session._id);
      req.sender = await endpoint(req.owner,req.sessionId);
      if (!req.sender) return res.sendStatus(403);
      const pending = !devices.includes(req.sender);
      if (pending) {
        if (!await store.live() || !(members.includes(req.owner) || invitees.includes(req.owner) && !memberSince.has(req.owner)) ||
            !(req.method === "GET" && ["/directory","/admission"].includes(req.path) ||
              req.method === "PUT" && req.path === "/package")) return res.sendStatus(403);
      } else if (!await allowed(req.sender)) return res.sendStatus(403);
      next();
    } catch { res.sendStatus(503); }
  });
  const floor = (device,owner) => admissions.get(device)?.epoch ?? memberSince.get(owner);
  await mountArchives({db,app,room,backups,media,inspect,allowed,floor});
  app.use("/probe", express.json({limit:"80kb"}), (req,res,next) => {
    if (req.body) inspect("api",req.body);
    next();
  });
  app.get("/probe/candidates",async (req,res) => {
    try {
      const list = await setup.find({room,device:{$exists:true}},{projection:{device:1}}).toArray();
      const candidates = list.map(record => record.device).filter(target => {
        if (revoked.has(target)) return false;
        try {
          changeRoster({devices,actor:req.sender,target,operation:"add",admin:alice,group});
          return members.includes(accountOf(target)) || !memberSince.has(accountOf(target));
        } catch { return false; }
      });
      res.json({candidates});
    } catch { res.sendStatus(503); }
  });
  app.get("/probe/admission",(req,res) => res.json(admissions.get(req.sender) || {pending:true}));
  app.get("/probe/directory", (req,res) => res.json({
    autoSetup:process.argv.includes("--automatic"),
    source:process.argv.includes("--automatic") ? "synthetic-source" : undefined,
    group, participants:initial, admin:alice, known, device:req.sender,
    version:3, owner:req.owner, session:req.sessionId, room, peer:peer(req.owner),
    creator:req.sender === alice, title:group ? "Private group" : req.owner === alice ? "Bob" : "Alice",
  }));
  const blobPath = "/probe/media/:id";
  const blobId = value => /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(value);
  app.put(blobPath, express.raw({type:"application/octet-stream",limit:3*1024*1024,inflate:false}), async (req,res) => {
    const {id} = req.params;
    if (!blobId(id) || !Buffer.isBuffer(req.body) || !req.body.length) return res.sendStatus(400);
    inspect("upload",req.body.toString("latin1"));
    const doc = {_id:id,room,sender:req.sender};
    try {
      await serialize(async () => {
        if (!await allowed(req.sender,true)) return res.sendStatus(403);
        try {
          await media.insertOne({...doc,epoch,bytes:req.body});
          res.sendStatus(201);
        } catch (e) {
          if (e.code !== 11000) throw e;
          const prior = await media.findOne(doc,{promoteBuffers:true});
          res.sendStatus(prior?.bytes.equals(req.body) ? 200 : 409);
        }
      });
    } catch { res.sendStatus(503); }
  });
  app.get(blobPath, async (req,res) => {
    if (!blobId(req.params.id)) return res.sendStatus(400);
    try {
      const record = await media.findOne({_id:req.params.id,room},{promoteBuffers:true});
      if (!record || record.epoch < floor(req.sender,req.owner)) return res.sendStatus(404);
      res.set("X-Content-Type-Options","nosniff").type("application/octet-stream").send(record.bytes);
    } catch { res.sendStatus(503); }
  });

  app.put("/probe/change",async (req,res) => {
    const {id,wire,target,cursor,operation,welcome} = req.body || {};
    const adding = operation === "add";
    if (!blobId(id) || typeof target !== "string" || !known.includes(accountOf(target)) ||
        Object.keys(req.body).sort().join() !== (adding ? "cursor,id,operation,target,welcome,wire" : "cursor,id,operation,target,wire"))
      return res.sendStatus(400);
    try {
      await serialize(async () => {
        const sender = req.sender;
        const old = await events.findOne({room,sender,id});
        if (old) return res.sendStatus(old.target === target && old.operation === operation && old.wire === wire ? 200 : 409);
        if (!await allowed(sender,true)) return res.sendStatus(403);
        const last = await events.findOne({room,sender:{$ne:sender}},{sort:{seq:-1}});
        if (cursor !== cursorOf(last?.seq)) return res.sendStatus(409);
        let next,removed;
        try {
          ({next,removed} = changeRoster({devices,actor:sender,target,operation,admin:alice,group}));
          validate(operation,wire,room,sender,id,{epoch});
          if (adding) validate("welcome",welcome,room,sender);
        } catch { return res.sendStatus(409); }
        const user = accountOf(target);
        const record = adding && await setup.findOne({_id:setupId("package",target),room});
        if (adding && (!record || revoked.has(target))) return res.sendStatus(409);
        if (adding && !members.includes(user)) {
          if (memberSince.has(user) || !invitees.includes(user) ||
              await User.countDocuments({_id:{$in:[...members,user]},isDeleted:{$ne:true},
                blockedUsers:{$nin:[...members,user]}}) !== members.length+1) return res.sendStatus(409);
        }
        const event = {room,sender,id,wire,target,operation};
        if (adding) event.package = record.wire;
        const joins = new Map(memberSince);
        const welcomes = new Map(admissions);
        const retired = new Set(revoked);
        if (adding) {
          if (!joins.has(user)) joins.set(user,epoch+1);
          welcomes.set(target,{wire:welcome,devices:next,epoch:epoch+1,cursor:cursorOf(state.seq+1)});
        }
        for (const device of removed) {
          retired.add(device);
          welcomes.delete(device);
        }
        await store.append(event,{changes:{devices:next,epoch:epoch+1,memberSince:[...joins],
          admissions:[...welcomes],revoked:[...retired]}});
        devices = next;
        members = accountsOf(next);
        epoch = state.epoch;
        memberSince = joins;
        revoked = retired;
        admissions = welcomes;
        for (const device of removed) io.to(device).emit("probe:revoked");
        notify(sender);
        res.sendStatus(201);
      });
    } catch { res.sendStatus(503); }
  });
  app.put("/probe/:kind", async (req,res) => {
    const {kind} = req.params;
    if (!["package","welcome"].includes(kind) || Object.keys(req.body).join() !== "wire") return res.sendStatus(400);
    if (kind === "welcome" && req.sender !== alice) return res.sendStatus(403);
    const {wire} = req.body;
    try { validate(kind,wire,room,req.sender,undefined,{recipients:initial.length-1}); } catch { return res.sendStatus(400); }
    try {
      await setup.insertOne({ _id:setupId(kind,req.sender), room, wire, ...(kind === "package" && {device:req.sender}) });
      res.sendStatus(201);
    } catch (error) {
      if (error.code !== 11000) return res.sendStatus(503);
      const previous = await setup.findOne({_id:setupId(kind,req.sender), room}).catch(() => null);
      res.sendStatus(previous?.wire === wire ? 200 : 409);
    }
  });
  app.get("/probe/:kind", async (req,res) => {
    try {
      if (req.params.kind === "events") {
        const selector = {room, sender:{$ne:req.sender}};
        const { after } = req.query;
        const floor = admissions.get(req.sender)?.cursor;
        if (after !== undefined && typeof after !== "string") return res.sendStatus(400);
        if (floor && (!after || after < floor)) return res.sendStatus(403);
        if (after) {
          if (!/^[a-f0-9]{24}$/.test(after)) return res.sendStatus(400);
          const seq = parseInt(after,16);
          if (!Number.isSafeInteger(seq) || seq > state.seq) return res.sendStatus(400);
          selector.seq = { $gt:seq };
        }
        const rows = await events.find(selector).sort({seq:1}).limit(40).toArray();
        return res.json(rows.map(row => ({...row,_id:cursorOf(row.seq)})));
      }
      if (!["package","welcome"].includes(req.params.kind)) return res.sendStatus(404);
      const who = req.params.kind === "welcome" ? alice : (req.query.member || peer(req.sender));
      if (typeof who !== "string" || who === req.sender || revoked.has(who)) return res.sendStatus(403);
      if (req.params.kind === "welcome" && !initial.includes(req.sender)) return res.sendStatus(403);
      if (!devices.includes(who)) {
        try { changeRoster({devices,actor:req.sender,target:who,operation:"add",admin:alice,group}); }
        catch { return res.sendStatus(403); }
      }
      const record = await setup.findOne({_id:setupId(req.params.kind,who), room});
      return record ? res.json({wire:record.wire}) : res.sendStatus(404);
    } catch { res.sendStatus(503); }
  });

  const session = socket => controller.getSession(socket.handshake.auth.token, "", true);
  io.use(async (socket,next) => {
    try {
      const account = await session(socket);
      const sender = account?.firebaseAuthenticated && await endpoint(String(account.user._id),String(account.session._id));
      if (account?.firebaseAuthenticated && await allowed(sender)) {
        socket.data.sender = sender;
        return next();
      }
    } catch { /* Invalid or unavailable session. */ }
    next(new Error("Unauthorized session"));
  });
  io.on("connection", socket => {
    const {sender} = socket.data;
    socket.join(sender);
    socket.on("probe:send", async (payload, ack) => {
      if (typeof ack !== "function") return;
      inspect("socket", payload);
      try {
        await serialize(async () => {
          const account = await session(socket);
          if (!account?.firebaseAuthenticated || await endpoint(String(account.user._id),String(account.session._id)) !== sender || !await allowed(sender,true))
            return ack({status:403});
          if (Object.keys(payload || {}).sort().join() !== "id,wire") return ack({status:400});
          const {id, wire} = payload;
          try { validate("application",wire,room,sender,id,{epoch}); }
          catch {
            const prior = epoch > 1 && typeof id === "string" && await events.findOne({room,sender,id});
            if (prior && prior.wire === wire) return ack({status:200,id,seq:prior.seq,duplicate:true});
            return ack({status:epoch > 1 ? 409 : 400});
          }
          const key = {room,sender,id};
          let duplicate = false, seq;
          try { seq = await store.append({...key,wire}); }
          catch (error) {
            if (error.code !== 11000) throw error;
            const prior = await events.findOne(key);
            if (prior?.wire !== wire) return ack({status:409});
            seq = prior.seq;
            duplicate = true;
          }
          notify(sender, duplicate ? undefined : id);
          if (dropAck) {
            dropAck = false;
            socket.disconnect(true);
            return;
          }
          ack({status:200,id,duplicate,seq});
        });
      } catch { ack({status:503}); }
    });
  });
  host.listen(port,"127.0.0.1");
  await once(host,"listening");
  return {app, room, origin:"http://127.0.0.1:" + host.address().port, events, setup, media, backups,
    dropNextAck:() => { dropAck = true; }, close:() => new Promise(resolve => io.close(resolve))};
}
