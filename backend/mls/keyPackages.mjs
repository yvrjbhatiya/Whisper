import { bytesToBase64, getCiphersuiteImpl, makeKeyPackageRef, wireformats } from "ts-mls";
import { identity, readFrame, suiteName } from "./wire.mjs";

const cipher = getCiphersuiteImpl(suiteName);
const conflict = () => { throw Object.assign(new Error("Enrollment conflict"),{mlsStatus:409}); };

export async function describePackage(wire,device) {
  const {keyPackage:kp} = readFrame(wire,wireformats.mls_key_package);
  if (identity(kp.leafNode)!==device) conflict();
  const {notBefore,notAfter}=kp.leafNode.lifetime;
  const ref=await makeKeyPackageRef(kp,(await cipher).hash);
  return {ref:bytesToBase64(ref),initKey:bytesToBase64(kp.initKey),
    pin:bytesToBase64(kp.leafNode.signaturePublicKey),
    first:Number(notBefore),last:Number(notAfter)};
}

export function checkLifetime(record) {
  const now=Math.floor(Date.now()/1000);
  if (!(record.first<=now && now<=record.last)) conflict();
}

// Consume the exact packages named by the SDK's Welcome. No separate
// read-then-delete window, and a lost HTTP response can be retried safely.
export async function consumePackages(setup,session,room,targets,wire,claim,creator) {
  const {welcome}=readFrame(wire,wireformats.mls_welcome);
  const refs=new Set(welcome.secrets.map(secret=>bytesToBase64(secret.newMember)));
  if (refs.size!==targets.length) conflict();
  const devices=creator ? [creator,...targets] : targets;
  const records=await setup.find({room,device:{$in:devices}},{session}).toArray();
  if (records.length!==devices.length) conflict();
  // Build 39 reads the other original devices' public signing credentials
  // from their signed package frames, sometimes after the Welcome commits.
  // Preserve only that public evidence when an older recipient needs it.
  const legacy = creator ? records.filter(row=>row.device!==creator && !row.identityV1) : [];
  const writes=[];
  for (const record of records) {
    if (record.usedBy || !record.wire) conflict();
    const fields=await describePackage(record.wire,record.device);
    checkLifetime(fields);
    if (record.device!==creator && !refs.delete(fields.ref)) conflict();
    if (legacy.some(row=>row.device!==record.device)) fields.publicIdentity=record.wire;
    writes.push({updateOne:{filter:{_id:record._id,usedBy:{$exists:false},wire:record.wire},
      update:{$set:{...fields,usedBy:claim},$unset:{wire:""}}}});
  }
  if (refs.size || (await setup.bulkWrite(writes,{session})).matchedCount!==devices.length) conflict();
}
