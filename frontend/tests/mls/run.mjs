import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { readFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { build } from "esbuild";
import { validateFrame } from "./wire.js";
import { testAuth } from "./firebase.mjs";
import { relay } from "../../../backend/tests/integration/mls.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const require = createRequire(import.meta.url);
const {chromium, _android} = require(process.env.PLAYWRIGHT_MODULE || "playwright-core");
const android = process.argv.includes("--android");
const reverse = (...args) => execFileSync(process.env.ADB_BINARY,["-s","emulator-5586","reverse",...args],{windowsHide:true});
const backend = createRequire(new URL("../../../backend/package.json", import.meta.url));
const mongoose = backend("mongoose");
const Session = backend("./models/Session");
const User = backend("./models/User");

const { outputFiles:[bundle] } = await build({
  absWorkingDir:process.cwd(), define:{"import.meta.env.MODE":JSON.stringify("mls-probe")},
  entryPoints:["tests/mls/probe.js"], bundle:true, minify:true, format:"esm", write:false, platform:"browser",
  external:["@hpke/chacha20poly1305","@hpke/dhkem-x448","@hpke/ml-kem","@hpke/hybridkem-x-wing",
    "@noble/curves/ed25519.js","@noble/curves/ed448.js","@noble/post-quantum/*"],
});

const accounts = ["alice","bob","outside"].map(username => ({
  user:{id:randomBytes(12).toString("hex"), username}, firebaseUid:randomUUID(),
}));
const marker = "whisper-private-" + randomUUID();
const leaks = new Set();
const counts = {};
const markers = [marker,Buffer.from(marker).toString("base64").slice(0,56)];
function inspect(channel,data) {
  const raw = typeof data === "string" ? data : JSON.stringify(data);
  counts[channel] = (counts[channel] || 0) + 1;
  if (markers.some(s => raw.includes(s)) || /signaturePrivateKey|initPrivateKey|hpkePrivateKey|keySchedule|secretTree/.test(raw))
    leaks.add(channel);
}
const log = console.log;
for (const name of ["log","warn","error"]) console[name] = (...args) => inspect("serverLog",args.map(String));
let browser, server, auth, emulator, port;
try {
  auth = await testAuth(accounts,{replica:true});
  for (const account of accounts) {
    const response = await fetch("http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=test", {
      method:"POST", headers:{"Content-Type":"application/json"},
      body:JSON.stringify({email:account.email,password:account.secret,returnSecureToken:true}),
    });
    assert.equal(response.status,200);
    account.token = (await response.json()).idToken;
  }
  const [alice,bob,outsider] = accounts;
  server = await relay(accounts.map(a=>a.user.id),validateFrame,inspect);
  const { origin, room, app, events } = server;
  const shell = (await readFile("app-shell-worker.js","utf8")).replaceAll("__WHISPER_SHELL__",
    JSON.stringify({cache:"whisper-shell-mls-test",files:["index.html","device.js"]}));
  app.get(["/","/index.html"], (_,res) => {
    res.set("Content-Security-Policy","default-src 'self'; connect-src 'self' " + origin.replace("http:","ws:"));
    res.type("html").send('<!doctype html><title>Local MLS test</title><script type="module" src="/device.js"></script>');
  });
  app.get("/device.js", (_,res) => res.type("js").send(bundle.text));
  app.get("/shell.js", (_,res) => res.type("js").send(shell));
  browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
  const config = (account,peer) => ({room,origin,me:account.user.id,peer:peer.user.id,token:account.token});
  let webview;
  if (android) {
    emulator = (await _android.devices()).find(item => item.serial() === "emulator-5586");
    assert.ok(emulator);
    port = "tcp:" + new URL(origin).port;
    reverse("--no-rebind",port,port);
    await emulator.shell("am start -n com.whisper.chat/.MainActivity");
    webview = await (await emulator.webView({pkg:"com.whisper.chat"},{timeout:45000})).page();
    await webview.waitForLoadState();
  }
  async function open(account,peer,existing) {
    const page = existing || (peer === alice && account === bob && webview) || await browser.newPage({viewport:{width:390,height:844}});
    if (!existing) {
      page.on("console",msg => inspect("browserLog",msg.text()));
      page.on("pageerror",() => leaks.add("pageError"));
      page.on("request",req => inspect("http",[req.url(),req.postData()]));
      page.on("websocket",ws => {
        for (const event of ["framesent","framereceived"]) ws.on(event,frame => inspect("ws",frame.payload));
      });
    }
    if (page === webview) {
      if (existing) await page.reload();
      assert.equal(new URL(page.url()).origin,"https://localhost");
      assert.ok(await page.evaluate(async () => (await window.Capacitor.Plugins.MlsVault.ready()).available));
      await page.addScriptTag({content:bundle.text,type:"module"});
      await page.waitForFunction(() => !!window.openProbe);
      await page.evaluate(params => window.openProbe(params),config(account,peer));
      return page;
    }
    await page.goto(origin);
    await page.evaluate(async params => {
      await navigator.serviceWorker.register("/shell.js");
      await navigator.serviceWorker.ready;
      await window.openProbe(params);
    },config(account,peer));
    return page;
  }
  const [a,b,c] = await Promise.all([open(alice,bob),open(bob,alice),open({...bob},alice)]);
  const [first,second,unknown] = await Promise.all([a,b,c].map(p => p.evaluate(() => window.probe.enroll())));
  const publish = (page,wire) => page.evaluate(value => window.probe.request("package",value),wire);
  await publish(a,first.wire);
  await publish(b,second.wire);
  await assert.rejects(publish(c,unknown.wire),/409/);
  const api = (token,path,options) => fetch(origin + path,{...options,headers:{Authorization:"Bearer " + token,
    "Content-Type":"application/json"}});
  assert.equal((await api(outsider.token,"/probe/events")).status,403);
  assert.equal((await api("invalid","/probe/events")).status,401);
  assert.equal((await api(alice.token,"/api/messages/command",{method:"POST",body:"{}"})).status,404);
  const establish = (page,pin,creator,substitute) => page.evaluate(
    args => window.probe.establish(...args),[pin,creator,substitute]);
  await assert.rejects(establish(a,second.pin,true,unknown.wire),/Unverified identity/);
  await establish(a,second.pin,true);
  await assert.rejects(establish(c,first.pin,false));
  await assert.rejects(establish(b,unknown.pin,false));
  await establish(b,first.pin,false);
  log("PASS Firebase sessions, room checks, independent device pins, substitution and unauthorized Welcome rejection");
  const connect = page => page.evaluate(() => window.probe.connect());
  const send = (page,body) => page.evaluate(value => window.probe.send(value),body);
  const submit = (page,frame) => page.evaluate(value => window.probe.submit(value),frame);
  const received = async (page,id,expected) => {
    await page.waitForFunction(id => window.probe.failed() || window.probe.received.some(row => row.id === id),id);
    const rows = await page.evaluate(id => window.probe.received.filter(row => row.id === id),id);
    assert.equal(rows.length,1);
    assert.ok(rows[0].body === expected,"Incorrect received text");
    return rows[0].ms;
  };
  await Promise.all([connect(a),connect(b)]);
  assert.equal((await submit(a,{id:randomUUID(),text:"plain control"})).status,400);
  assert.equal((await submit(a,{id:randomUUID(),wire:"bm90IG1scw=="})).status,400);
  const enc = [], dec = [], total = [];
  for (let i=0; i<10; i++) {
    const body = marker + "/text/" + i + " 🌙";
    const started = performance.now();
    const {id,ms} = await send(i%2 ? b : a,body);
    dec.push(await received(i%2 ? a : b,id,body));
    enc.push(ms);
    total.push(performance.now()-started);
  }
  const median = values => {
    values.sort((x,y)=>x-y);
    return +((values[4]+values[5])/2).toFixed(2);
  };
  log("10 alternating messages, median ms", {encrypt:median(enc),decrypt:median(dec),browserRoundTrip:median(total),
    testBundleBytes:bundle.contents.length});
  await a.context().setOffline(true);
  if (android) await b.evaluate(() => window.dispatchEvent(new Event("offline")));
  else await b.context().setOffline(true);
  const pendingBody = marker + "/offline";
  const pending = await send(a,pendingBody);
  const pendingFrames = page => page.evaluate(() => window.probe.pending());
  const [frame] = await pendingFrames(a);
  assert.equal(frame.id,pending.id);
  assert.equal(await events.countDocuments(),10);
  await open(alice,bob,a);
  assert.deepEqual(await pendingFrames(a),[frame]);
  await a.context().setOffline(false);
  for (let attempt=0; (await pendingFrames(a)).length; attempt++) {
    assert.ok(attempt < 120, "Outbox did not drain on reconnect");
    await delay(100);
  }
  const row = await events.findOne({id:frame.id});
  assert.ok(row, "Missing committed event");
  assert.ok(row.wire === frame.wire);
  const event = {...row,_id:row.seq.toString(16).padStart(24,"0")};
  const accept = (page,value) => page.evaluate(e => window.probe.accept(e),value);
  const damaged = Buffer.from(frame.wire,"base64");
  damaged[damaged.length-1] ^= 1;
  await assert.rejects(accept(b,{...event,wire:damaged.toString("base64")}));
  await assert.rejects(accept(b,{...event,id:randomUUID()}));
  assert.equal(await b.evaluate(() => window.probe.received.length),5);
  if (android) await b.evaluate(() => window.dispatchEvent(new Event("online")));
  else await b.context().setOffline(false);
  await received(b,frame.id,pendingBody);
  await assert.rejects(accept(b,event));
  await open(bob,alice,b);
  assert.ok(await b.evaluate(id => window.probe.read(id),frame.id) === pendingBody);
  await connect(b);
  assert.equal((await submit(a,frame)).duplicate,true);
  assert.equal((await submit(a,{...frame,wire:damaged.toString("base64")})).status,409);
  assert.equal(await events.countDocuments(),11);
  log("PASS cold offline reload, identical retry, late catch-up, encrypted local read, tamper, replay and duplicate checks");
  server.dropNextAck();
  await assert.rejects(send(a,marker + "/lost-ack"),/disconnected|timed out/i);
  const [lost] = await pendingFrames(a);
  await received(b,lost.id,marker + "/lost-ack");
  await open(alice,bob,a);
  assert.deepEqual(await pendingFrames(a),[lost]);
  await connect(a);
  await send(a,marker + "/follow-up").then(result => received(b,result.id,marker + "/follow-up"));
  assert.equal((await pendingFrames(a)).length,0);
  assert.equal(await events.countDocuments(),13);
  assert.equal(await events.countDocuments({id:lost.id,wire:lost.wire}),1);
  assert.equal(await b.evaluate(id => window.probe.received.filter(e => e.id === id).length,lost.id),1);
  log("PASS forced socket disconnect after database write, cold restart and exactly one stored event");
  await User.updateOne({_id:bob.user.id},{$addToSet:{blockedUsers:alice.user.id}});
  assert.equal((await submit(a,frame)).status,403);
  assert.equal((await api(alice.token,"/probe/events")).status,403);
  await User.updateOne({_id:bob.user.id},{$pull:{blockedUsers:alice.user.id}});
  await Session.updateMany({userId:alice.user.id},{$set:{revokedAt:new Date()}});
  assert.equal((await submit(a,frame)).status,403);
  assert.equal((await api(alice.token,"/probe/events")).status,401);
  assert.equal(await mongoose.connection.collection("messages").countDocuments(),0);
  for (const name of await mongoose.connection.db.listCollections().toArray()) {
    for (const doc of await mongoose.connection.collection(name.name).find().toArray()) inspect("mongo",doc);
  }
  for (const page of [a,b,c]) {
    const result = await page.evaluate(async ([marker, room]) => {
      const names = (await indexedDB.databases()).filter(d => d.name.includes("whisper-mls-probe:") && d.name.endsWith(room));
      if (names.length !== 1) return false;
      return new Promise((resolve,reject) => {
        const open = indexedDB.open(names[0].name);
        open.onerror = reject;
        open.onsuccess = () => {
          const read = open.result.transaction("pending").objectStore("pending").getAll();
          read.onerror = reject;
          read.onsuccess = () => {
            open.result.close();
            resolve(read.result.every(r => r.iv && r.data && !new TextDecoder().decode(r.data).includes(marker)));
          };
        };
      });
    },[marker,room]);
    assert.ok(result);
  }
  assert.deepEqual([...leaks],[]);
  log("PASS block and session revocation, empty legacy messages, encrypted local records, marker scans",counts);
} finally {
  console.log = log;
  await emulator?.close();
  if (port) reverse("--remove",port);
  await browser?.close();
  await server?.close();
  await auth?.close();
}
