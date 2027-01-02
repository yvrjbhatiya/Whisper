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
