import Session from "../models/Session.js";
import {describePackage,checkLifetime} from "./keyPackages.mjs";
import {validateFrame} from "./wire.mjs";

const refuse = status => { throw Object.assign(new Error("Invalid device package"),{mlsStatus:status}); };
const available = () => ({room:null,last:{$gt:Math.floor(Date.now()/1000)+600}});
export function reservePackages({setup,endpoints,transact}) {
  async function upload(req,res) {
    const wires = req.body?.packages;
    if (!Array.isArray(wires) || !wires.length || wires.length>8) refuse(400);
    const records = await Promise.all(wires.map(async wire=>{
      try { validateFrame("package",wire,"",req.owner); } catch { refuse(400); }
      const info = await describePackage(wire,req.owner);
      checkLifetime(info);
      return {...info,wire,_id:"reserve:"+info.ref,owner:req.owner,sessionId:req.sessionId,room:null,identityV1:true};
    }));
    await transact(async session=>{
      if (!await Session.exists({_id:req.sessionId,userId:req.owner,revokedAt:null}).session(session)) refuse(403);
      for (const record of records) {
        await setup.updateOne({_id:record._id,sessionId:req.sessionId,owner:req.owner},
          {$setOnInsert:record},{session,upsert:true});
      }
      if (await setup.countDocuments({sessionId:req.sessionId,...available()},{session})>8) refuse(409);
    });
    res.sendStatus(200);
  }

  // Assign a different signing key per room. Keep the unique initKey index
  // throughout reservation, assignment and final Welcome consumption.
  async function assign(room,accounts) {
    if (!accounts.length) return [];
    const candidates = await setup.find({...available(),owner:{$in:accounts}},
      {projection:{sessionId:1,owner:1,ref:1}}).toArray();
    if (!candidates.length) return [];
    const sessions = await Session.find({_id:{$in:candidates.map(c=>c.sessionId)},revokedAt:null})
      .sort({lastActiveAt:-1}).select("userId").lean();
    const chosen = new Map();
    for (const row of sessions) {
      const item = candidates.find(c=>c.sessionId===String(row._id) && c.owner===String(row.userId));
      if (item && !chosen.has(item.owner)) chosen.set(item.owner,item);
    }
    if (!chosen.size) return [];
    return transact(async session=>{
      const assigned=[];
      for (const {owner,sessionId,ref,_id} of chosen.values()) {
        if (await endpoints.findOne({room,device:owner},{session})) continue;
        if (!await Session.exists({_id:sessionId,userId:owner,revokedAt:null}).session(session)) continue;
        if (!(await setup.updateOne({_id,...available()},{$set:{room,device:owner}},{session})).matchedCount) continue;
        await endpoints.insertOne({_id:room+":"+sessionId,room,sessionId,device:owner,reserve:ref,automatic:true},{session});
        assigned.push(owner);
      }
      return assigned;
    });
  }
  const count = sessionId => setup.countDocuments({sessionId,...available()});
  return {upload,assign,count};
}
