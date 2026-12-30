import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import Room from "../../models/Room.js";
import {accountOf,accountsOf} from "../../../frontend/tests/mls/roster.js";

export const cursorOf = seq => seq ? seq.toString(16).padStart(24,"0") : "";

export async function openStore(db,{initial,known,group,resume}) {
  assert.equal(process.env.NODE_ENV,"test");
  assert.equal(db.host,"127.0.0.1");
  assert.equal(db.name,"whisper_mls_test");
  const rooms = db.collection("mls_probe_rooms");
  const endpoints = db.collection("mls_probe_endpoints");
  const events = db.collection("mls_probe_events");
  const room = resume ?? "mls-fixture-"+randomUUID();
  assert.match(room,/^mls-fixture-[a-f0-9-]{36}$/);
  const instance = randomUUID();
  await Promise.all([
    rooms.createIndex({instance:1}),
    endpoints.createIndex({room:1,device:1},{unique:true}),
    events.createIndex({room:1,id:1},{unique:true}),
    events.createIndex({room:1,seq:1},{unique:true}),
    Room.init(),
  ]);
  const transact = fn => db.getClient().withSession(session => session.withTransaction(
    () => fn(session),{readConcern:{level:"snapshot"},writeConcern:{w:"majority",j:true}}));
  if (!resume) {
    await transact(async session => {
      await Room.create([{roomName:room,owner:initial[0],isPrivate:true,isDirect:!group,
        requestStatus:"accepted",members:initial}],{session});
      await rooms.insertOne({_id:room,version:1,instance,initial,known,group,devices:initial,
        memberSince:initial.map(user => [user,1]),revoked:[],admissions:[],seq:0,epoch:1},{session});
    });
  }
  const state = await rooms.findOneAndUpdate({_id:room,version:1,initial,known,group},
    {$set:{instance}},{returnDocument:"after",includeResultMetadata:false});
  assert.ok(state,"Unknown room or incompatible directory");
  const live = () => rooms.findOne({_id:room,instance},{projection:{_id:1}});
  const cache = new Map();
  async function endpoint(user,session) {
    if (!known.includes(user) || !/^[a-f0-9]{24}$/.test(session)) return null;
    const _id = room+":"+session;
    let device = cache.get(session);
    if (!device) {
      const existing = await endpoints.findOne({_id});
      device = existing?.device;
      if (!device) {
        try {
          await endpoints.insertOne({_id,room,device:user});
          device = user;
        } catch (error) {
          if (error.code !== 11000) throw error;
          const record = await endpoints.findOneAndUpdate({_id},{$setOnInsert:{room,device:user+"."+randomUUID()}},
            {upsert:true,returnDocument:"after",includeResultMetadata:false});
          device = record.device;
        }
      }
      if (cache.size >= 128) cache.delete(cache.keys().next().value);
      cache.set(session,device);
    }
    return accountOf(device) === user ? device : null;
  }
  async function append(event,mutation) {
    const seq = state.seq+1;
    const changes = mutation?.changes || {};
    await transact(async session => {
      const guarded = await rooms.updateOne({_id:room,instance,seq:state.seq,epoch:state.epoch},
        {$set:{...changes,seq}},{session});
      if (guarded.modifiedCount !== 1) throw new Error("Relay replaced or write conflict");
      if (mutation) {
        const current = accountsOf(state.devices);
        const next = accountsOf(changes.devices);
        const added = next.find(id => !current.includes(id));
        const removed = current.find(id => !next.includes(id));
        if (added || removed) {
          const result = await Room.updateOne({roomName:room,owner:initial[0],members:{$all:current,$size:current.length}},
            added ? {$addToSet:{members:added}} : {$pull:{members:removed},$addToSet:{removedMembers:removed}},{session});
          if (result.modifiedCount !== 1) throw new Error("Room membership changed");
        }
      }
      await events.insertOne({...event,room,seq},{session});
    });
    Object.assign(state,changes,{seq});
    return seq;
  }
  return {state,room,events,append,endpoint,live};
}
