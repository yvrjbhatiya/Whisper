import test from "node:test";
import assert from "node:assert/strict";
import { setImmediate as settle } from "node:timers/promises";
import { uploadWindow } from "../src/mls/uploadWindow.js";

const jobs = [1,2,3].map(id=>({id,epoch:2,files:{}}));
test("ciphertext uploads overlap, stay bounded and do not unblock an earlier job", async()=>{
  const sends=[], done=[];
  let wakes=0;
  const pool=uploadWindow(({id})=>new Promise(resolve=>{ sends.push(id); done[id]=resolve; }),()=>wakes++);
  const abort=new AbortController();
  pool.prepare(jobs,1,abort.signal);
  await settle();
  assert.deepEqual(sends,[]);
  pool.prepare(jobs,2,abort.signal);
  pool.prepare(jobs,2,abort.signal);
  await settle();
  assert.deepEqual(sends,[1,2]);
  done[2]();
  await settle();
  assert.equal(pool.ready(1),false);
  assert.equal(pool.ready(2),true);
  done[1]();
  await settle();
  assert.equal(pool.ready(1),true);
  pool.forget(1);
  pool.prepare(jobs.slice(1),2,abort.signal);
  await settle();
  assert.deepEqual(sends,[1,2,3]);
  abort.abort();
  pool.clear();
  done[3]();
  await settle();
  assert.equal(wakes,2);
  assert.equal(pool.ready(3),false);
});

test("failed transfer retries with the same durable job",async()=>{
  const ids=[];
  const pool=uploadWindow(async ({id})=>{ids.push(id); if(ids.length===1) throw Error("offline");},()=>{});
  const {signal}=new AbortController();
  pool.prepare([jobs[0]],2,signal);
  await settle();
  assert.throws(()=>pool.ready(1),/offline/);
  pool.prepare([jobs[0]],2,signal);
  await settle();
  assert.equal(pool.ready(1),true);
  assert.deepEqual(ids,[1,1]);
});
