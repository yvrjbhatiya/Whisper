import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {changeRoster as local} from "../src/mls/roster.js";
import {changeRoster as relay} from "../../backend/mls/roster.mjs";

const accounts = Array.from({length:26},(_,i)=>i.toString(16).padStart(24,"0"));
const [admin,peer] = accounts;
for (const [name,change] of [["app",local],["relay",relay]]) {
  test(name+" counts group members separately from their linked devices",()=>{
    const add = (devices,actor,target)=>change({admin,group:true,devices,actor,target,operation:"add"}).next;
    let devices = [admin,peer];
    for (const id of accounts.slice(2,25)) devices = add(devices,admin,id);
    assert.throws(()=>add(devices,admin,accounts[25]));
    for (const id of accounts.slice(0,25)) {
      for (let i=1;i<4;i++) devices = add(devices,id,id+"."+randomUUID());
      assert.throws(()=>add(devices,id,id+"."+randomUUID()));
    }
    assert.equal(devices.length,100);
    const result = change({admin,group:true,devices,actor:admin,target:peer,operation:"remove"});
    assert.equal(result.removed.length,4);
    assert.equal(add(result.next,admin,accounts[25]).length,97);
  });
}
