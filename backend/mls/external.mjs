import {wireformats,bytesToBase64,senderTypes,contentTypes,defaultProposalTypes} from "ts-mls";
import Room from "../models/Room.js";
import {readFrame,identity,text,validId} from "./wire.mjs";
import {checkLifetime} from "./keyPackages.mjs";
import {accountOf,reconcileRoster} from "./roster.mjs";

// External commits can only add a session of an already admitted account.
// No public application messages, inline removes, or membership invitations.
export function externalJoin({rooms,setup,endpoints,events,transact,notify,fail,cursor}) {
  async function eligible(req) {
    const {state,room,members}=req.mls;
    const {devices,admin,group}=state;
    if (!state.established || !devices.some(d=>accountOf(d)===req.owner) ||
        devices.some(d=>!members.includes(accountOf(d))) ||
        state.infoEpoch!==state.epoch || !state.info ||
        await endpoints.countDocuments({room,device:{$in:devices},automatic:true})!==devices.length) return null;
    try {
      return reconcileRoster({devices,admin,group,actor:devices[0],target:req.sender,operation:"add"}).next;
    } catch { return null; }
  }
  async function info(req,res) {
    const {state,room}=req.mls;
    const {wire}=req.body;
    let context;
    try { context=readFrame(wire,wireformats.mls_group_info).groupInfo.groupContext; }
    catch { fail(400); }
    if (text(context.groupId)!==room || !state.established || context.epoch!==BigInt(state.epoch)) fail(409);
    await rooms.updateOne({_id:room,epoch:state.epoch,infoEpoch:{$ne:state.epoch}},
      {$set:{info:wire,infoEpoch:state.epoch}});
    res.sendStatus(200);
  }
  async function join(req,res) {
    const {room,state,members,chat}=req.mls;
    const {sender}=req;
    const {wire,id}=req.body;
    if (!validId(id)) fail(400);
    const prior=await events.findOne({room,id});
    if (prior) {
      if (prior.sender!==sender || prior.operation!=="external" || prior.wire!==wire) fail(409);
      return res.json({seq:prior.seq});
    }
    const next=await eligible(req);
    if (!next) fail(409);
    let data;
    try { data=readFrame(wire,wireformats.mls_public_message).publicMessage.content; }
    catch { fail(400); }
    const leaf=data.commit?.path?.leafNode;
    if (!leaf || data.sender.senderType!==senderTypes.new_member_commit ||
        data.contentType!==contentTypes.commit || text(data.groupId)!==room ||
        data.epoch!==BigInt(state.epoch) || text(data.authenticatedData)!==id ||
        identity(leaf)!==sender || data.commit.proposals.length!==1 ||
        data.commit.proposals[0].proposal?.proposalType!==defaultProposalTypes.external_init) fail(400);
    const seq=state.seq+1,epoch=state.epoch+1;
    const admissions=new Map(state.admissions);
    admissions.set(sender,{external:true,epoch,cursor:cursor(seq)});
    await transact(async session=>{
      const pkg=await setup.findOne({room,device:sender,usedBy:{$exists:false}},{session});
      if (!pkg || pkg.pin!==bytesToBase64(leaf.signaturePublicKey)) fail(409);
      checkLifetime(pkg);
      if (!(await Room.collection.updateOne({_id:chat._id,updatedAt:chat.updatedAt,members:chat.members},
        {$inc:{mlsWrites:1}},{session})).matchedCount) fail(409);
      if (!(await rooms.updateOne({_id:room,epoch:state.epoch,seq:state.seq},
        {$set:{seq,epoch,devices:next,admissions:[...admissions]}},{session})).matchedCount) fail(409);
      await setup.updateOne({_id:pkg._id},{$set:{usedBy:id},$unset:{wire:""}},{session});
      await events.insertOne({room,sender,id,seq,wire,target:sender,operation:"external",pin:pkg.pin},{session});
    });
    notify(members,room,id);
    res.json({seq});
  }
  return {eligible,info,join};
}
