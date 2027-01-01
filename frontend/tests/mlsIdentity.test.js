import test from "node:test";
import assert from "node:assert/strict";
import {rememberIdentity} from "../src/mls/identity.js";

test("remembered MLS keys survive a session change, removals and failed substitutions", async () => {
  const db = new Map();
  const store = {
    readMany:async ids=>ids.map(id=>db.get(id)),
    commit:async rows=>rows.forEach(row=>db.set(row.id,row)),
  };
  const dm = {name:"room",source:"dm-"+"a".repeat(24),isDirect:true,peer:"b",roster:{admin:"a",initial:["a","b"]}};
  const pins = {a:"A",b:"B"};
  await rememberIdentity(store,dm,pins);
  await rememberIdentity(store,{...dm,session:"new"},{...pins,c:"C"});
  await rememberIdentity(store,dm,pins);
  for (const replacement of [{b:"other"},{c:"changed"}])
    await assert.rejects(rememberIdentity(store,dm,{...pins,...replacement}),{status:409});
  for (const replacement of [{peer:"c"},{name:"other"},{name:"new",source:"dm-"+"b".repeat(24)},
    {roster:{...dm.roster,admin:"b"}}])
    await assert.rejects(rememberIdentity(store,{...dm,...replacement},pins),{status:409});
  await rememberIdentity(store,dm,pins);
  await rememberIdentity(store,{...dm,name:"group",isDirect:false},{a:"GA",b:"GB"});
  assert.deepEqual(db.get(":identity:room").pins,{...pins,c:"C"});
});
