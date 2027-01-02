import test from "node:test";
import assert from "node:assert/strict";
import {refill,takePackage} from "../../src/mls/reserve.js";
import {describePackage} from "../../../backend/mls/keyPackages.mjs";

test("durable package batch retries, room binding and refill",async()=>{
  const rows=new Map(),owner="1".repeat(24),session="2".repeat(24);
  const access=fn=>fn({read:id=>rows.get(id),save:r=>rows.set(r.id,r),finish:id=>rows.delete(id),
    commit:items=>items.forEach(r=>rows.set(r.id,r))});
  const published=[];
  const opts={access,owner,session,count:0,publish:wires=>published.push(wires)};
  await assert.rejects(refill({...opts,publish:w=>{published.push(w); throw Error("offline");}}));
  await refill(opts);
  assert.deepEqual(published[0],published[1]);
  const packages=await Promise.all(published[0].map(w=>describePackage(w,owner)));
  assert.equal(new Set(packages.map(p=>p.pin)).size,8);
  const ref=packages[0].ref;
  await assert.rejects(takePackage(access,session,"room",ref,()=>{throw Error("crash");}));
  await assert.rejects(takePackage(access,session,"other",ref,()=>{}));
  await takePackage(access,session,"room",ref,r=>assert.equal(r.wire,published[0][0]));
  await assert.rejects(takePackage(access,session,"room",ref,()=>{}));
  await refill({...opts,count:7});
  assert.equal(published[2].length,1);
  assert.ok(!published[0].includes(published[2][0]));
});

test("directory enrollment never treats comparison as a cryptographic failure",async()=>{
  const {conversationEncryption}=await import("../../src/lib/encryptionStatus.js");
  const room={name:"mls:sample",protocol:"mls",roster:{device:"a",automatic:true},
    group:{partial:true,members:["a","b","c"]}};
  const view={state:"ready",members:["a","b"],pins:{a:"key1",b:"key2"},
    verifiedSession:{device:"a",epoch:3,room:room.name,encryptedOnly:true,mismatch:{b:true}}};
  assert.equal(conversationEncryption(room,view),"verified");
  assert.equal(conversationEncryption(room,{...view,state:"offline"}),"initializing");
  assert.equal(conversationEncryption(room,{...view,verificationFailed:true}),"unavailable");
  assert.equal(conversationEncryption(room,{...view,pins:{a:"key1"}}),"unavailable");
  assert.equal(conversationEncryption({...room,group:{partial:true,members:["a","c"]}},view),"initializing");
});

test("automatic roster rules agree on both sides and protect the last device",async()=>{
  const a="1".repeat(24),b="2".repeat(24),c="3".repeat(24),d=b+".00000000-0000-0000-0000-000000000001";
  for (const mod of [await import("../../src/mls/roster.js"),await import("../../../backend/mls/roster.mjs")]) {
    for (const group of [true,false]) {
      const opts={devices:[a,b],admin:a,actor:a,group};
      const {next}=mod.reconcileRoster({...opts,operation:"add",target:d});
      assert.deepEqual(next,[a,b,d]);
      assert.throws(()=>mod.reconcileRoster({...opts,operation:"revoke",target:b}));
      assert.throws(()=>mod.reconcileRoster({...opts,operation:"remove",target:a}));
      assert.deepEqual(mod.reconcileRoster({...opts,devices:next,operation:"revoke",target:b}).next,[a,d]);
      if (!group) assert.throws(()=>mod.reconcileRoster({...opts,operation:"add",target:c}));
    }
  }
});
