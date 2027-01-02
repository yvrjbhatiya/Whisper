import {bytesToBase64,defaultCredentialTypes,encode,generateKeyPackage,getCiphersuiteImpl,
  makeKeyPackageRef,privateKeyPackageEncoder,protocolVersions,wireformats} from "ts-mls";
import {pack,suiteName,utf8} from "./wire.js";

export async function refill({owner,session,count,access,publish}) {
  if (!Number.isSafeInteger(count) || count<0 || count>=8) return;
  const cipherSuite = await getCiphersuiteImpl(suiteName);
  const id = ":publishing:"+session;
  const pending = await access(async db=>{
    const retry = await db.read(id);
    if (retry && retry.expires>Date.now()+600000) return retry;
    const records=[];
    for (let i=count;i<8;i++) {
      const {publicPackage:keyPackage,privatePackage} = await generateKeyPackage({cipherSuite,
        credential:{credentialType:defaultCredentialTypes.basic,identity:utf8(owner)}});
      const ref = bytesToBase64(await makeKeyPackageRef(keyPackage,cipherSuite.hash));
      const secret = encode(privateKeyPackageEncoder,privatePackage);
      try {
        records.push({id:":reserve:"+session+":"+ref,secret:bytesToBase64(secret),
          expires:Number(keyPackage.leafNode.lifetime.notAfter)*1000,
          wire:pack({version:protocolVersions.mls10,wireformat:wireformats.mls_key_package,keyPackage})});
      } finally { secret.fill(0); }
    }
    const batch = {id,expires:records[0].expires,packages:records.map(item=>item.wire)};
    await db.commit([...records,batch]);
    return batch;
  });
  await publish(pending.packages);
  await access(async db=>{
    if ((await db.read(id))?.packages[0]===pending.packages[0]) await db.finish(id);
  });
}

export function takePackage(access,session,room,ref,save) {
  return access(async db=>{
    const id = ":reserve:"+session+":"+ref;
    const record = await db.read(id);
    if (!record || record.room && record.room!==room) throw new Error("Missing reserved package");
    await db.save({...record,room});
    await save({id:":enrollment",secret:record.secret,wire:record.wire});
    await db.finish(id);
  });
}
