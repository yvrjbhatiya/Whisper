import {execFileSync} from "node:child_process";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { checkMedia } from "./mediaCheck.mjs";
import { checkGiphy } from "./giphy.mjs";
import { validateFrame } from "./wire.js";
import { testAuth } from "./firebase.mjs";
import { relay } from "../../../backend/tests/integration/mls.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const backend = createRequire(new URL("../../../backend/package.json", import.meta.url));
const {chromium,_android} = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || "playwright-core");
const android = process.argv.includes("--android");
const automatic = process.argv.includes("--automatic");
const durable = process.argv.includes("--durable");
const stress = process.argv.includes("--stress");
const devices = durable || process.argv.includes("--devices");
const group = process.argv.includes("--group");
const names = group ? ["Alice","Bob","Charlie"] : ["Alice","Bob"];
const accounts = names.map(name => name.toLowerCase()).map(username => ({
  user:{id:randomBytes(12).toString("hex"),username},firebaseUid:randomUUID(),
}));
const guest = group && devices ? {user:{id:randomBytes(12).toString("hex"),username:"diana"},firebaseUid:randomUUID()} : null;
let recoverySecret;
const marker = "private-" + randomUUID();
const leaks = new Set();
const attempts = new Map();
async function checkStore(page, pending) {
  const result = await page.evaluate(async marker => {
    const entry = (await indexedDB.databases()).find(item => item.name.includes("whisper-mls-probe:"));
    return new Promise((resolve,reject) => {
      const open = indexedDB.open(entry.name);
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        const read = db.transaction("pending").objectStore("pending").getAll();
        read.onsuccess = () => {
          db.close();
          resolve({sealed:read.result.length > 1 && read.result.every(record =>
            record.data instanceof ArrayBuffer && record.iv instanceof Uint8Array &&
            !JSON.stringify(record).includes(marker) && !new TextDecoder().decode(record.data).includes(marker)),
            pending:read.result.filter(record => !record.id.startsWith(":")).length});
        };
        read.onerror = () => reject(read.error);
      };
    });
  },marker);
  assert.deepEqual(result,{sealed:true,pending});
}
const inspect = (channel, data) => {
  if (channel === "socket") {
    const previous = attempts.get(data.id);
    if (previous && previous.wire !== data.wire) leaks.add("changed retry");
    attempts.set(data.id,{wire:data.wire,count:(previous?.count || 0)+1});
  }
  const value = typeof data === "string" ? data : JSON.stringify(data);
  if (process.argv.includes("--stickers") && channel !== "web storage" &&
      /mochi\.love|sprout\.cool|emoji\.1f600/.test(value)) leaks.add(channel);
  if ((recoverySecret && value.includes(recoverySecret)) || value.includes(marker) || /signaturePrivateKey|initPrivateKey|hpkePrivateKey|keySchedule|secretTree/.test(value))
    leaks.add(channel);
};
const pages = [];
let browser, device, auth, server;
const entry = page => page.locator(automatic ? '[data-room="synthetic-source"]' : '[data-room^="mls-fixture-"]').first();
const enter = page => entry(page).click();
const exact = (page, text) => page.getByText(text,{exact:true}).first();
const button = (page,name) => page.getByRole("button",{name,exact:true}).first().click();
const input = page => page.locator("textarea:visible").first();
async function send(page, text, action = "Send message") {
  await input(page).fill(text);
  await button(page,action);
  await page.waitForFunction(() => document.querySelector("textarea")?.value === "");
}
async function select(page, text, action) {
  await exact(page,text).click({button:"right"});
  await button(page,action);
}
async function checkResume(b,expected) {
  const home = String(await device.shell("am start -W -a android.intent.action.MAIN -c android.intent.category.HOME"));
  assert.match(home,/Status: ok/);
  await b.waitForFunction(() => window.testLifecycle.some(([name]) => name === "whisper:mls-pause"),null,{polling:250});
  assert.equal(await b.evaluate(async () => (await window.Capacitor.Plugins.MlsVault.ready()).available),false);
  await b.locator("[data-mls-verified]").waitFor({state:"detached"});
  const resumed = String(await device.shell("am start -W -n com.whisper.chat/.MainActivity"));
  assert.match(resumed,/Status: ok/);
  await b.waitForFunction(() => !document.hidden && window.testLifecycle.some(([name]) => name === "whisper:mls-resume"));
  await ready(b);
  await exact(b,expected).waitFor();
  assert.ok(await b.evaluate(async () => (await window.Capacitor.Plugins.MlsVault.ready()).available));
  console.log("PASS Android background and resume");
}
const ready = page => page.locator("[data-mls-verified]").waitFor();
try {
  auth = await testAuth(guest ? [...accounts,guest] : accounts,{replica:true});
  async function start(resume,port = 0) {
    server = await relay(accounts.map(a => a.user.id),validateFrame,inspect,{group,invitees:guest ? [guest.user.id] : [],port,resume});
    const {app} = server;
    app.use((req,res,next) => {
      if (android && req.headers.origin === "https://localhost") {
        res.set("Access-Control-Allow-Origin","https://localhost");
        res.set("Access-Control-Allow-Headers","Authorization,Content-Type");
        if (req.method === "OPTIONS") return res.sendStatus(204);
      }
      res.set("Content-Security-Policy","default-src 'self'; connect-src 'self' ws://127.0.0.1:* http://127.0.0.1:9099" + (process.argv.includes("--giphy") ? " https://api.giphy.com https://media1.giphy.com https://media2.giphy.com" : "") + "; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src 'self' blob:");
      next();
    });
    auth.mount(app);
    const users = backend("./controllers/userController");
    app.post("/api/users/logout",users.authenticate,users.logout);
    if (automatic) {
      app.get("/api/rooms", (req,res) => res.json([{name:"synthetic-source",displayName:"Private chat",isDirect:true,isPrivate:true}]));
      app.get("/api/messages/getMessages/synthetic-source", (req,res) => res.json({messages:[{
        _id:"1234567890abcdef12345678",room:"synthetic-source",text:"Old history sample",user:"Alice",
        userId:accounts[0].user.id,timestamp:new Date().toISOString(),
      }]}));
    }
    app.use("/api",(req,res) => req.path === "/sync/chat" ? res.sendStatus(503) :
      res.json({rooms:[],requests:[],profiles:[]}));
    app.use(backend("express").static("node_modules/.cache/whisper-mls-stage"));
  }
  await start();
  const origin = server.origin;
  async function restart(crashDB) {
    const {room} = server;
    await server.close();
    if (crashDB) await auth.restartDB();
    await start(room,Number(new URL(origin).port));
    assert.equal(server.origin,origin);
    assert.equal(server.room,room);
  }
  if (android) {
    const connections = await _android.devices();
    device = connections.find(d => d.serial() === "emulator-5586");
    await Promise.all(connections.filter(d => d !== device).map(d => d.close()));
    assert.ok(device);
    execFileSync(process.env.ADB_BINARY || "adb",["-s",device.serial(),"reverse","tcp:5000","tcp:"+new URL(origin).port],
      {windowsHide:true});
    await device.shell("am start -n com.whisper.chat/.MainActivity");
  }
  browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
  const login = async ({email,secret}) => {
    const native = android && pages.length === 1;
    const page = native ? await (await device.webView({pkg:"com.whisper.chat"},{timeout:45000})).page() :
      await (await browser.newContext({viewport:{width:390,height:840},colorScheme:pages.length ? "dark":"light"})).newPage();
    pages.push(page);
    page.setDefaultTimeout(android ? 45000 : 12000);
    page.on("pageerror",e => { console.log("Page error",e.name); leaks.add("pageerror"); });
    page.on("console",msg => inspect("console",msg.text()));
    page.on("websocket",ws => ws.on("framesent",frame => inspect("websocket",frame.payload.toString())));
    page.on("request",req => {
      if (process.argv.includes("--giphy") && req.url() === "https://media2.giphy.com/media/v1.abc_DEF/Gif123/giphy.gif?cid=abc&rid=giphy.gif&ct=g&test=" + marker) return;
      const data = req.url() + (req.postDataBuffer()?.toString() || "");
      inspect("network",data);
      if (req.url().includes("/api/") && data.includes(server.room)) leaks.add("legacy");
    });
    if (native) page.on("worker",() => console.log("WebView worker created"));
    if (!native) {
      if (pages.length === 1) await page.addInitScript(() => {
        const listen = EventTarget.prototype.addEventListener;
        EventTarget.prototype.addEventListener = function(type, ...args) {
          if (type === "suspend" && this.constructor === EventTarget) window.roomEvents = this;
          return listen.call(this, type, ...args);
        };
      });
      await page.goto(origin);
    }
    else {
      assert.equal(new URL(page.url()).origin,"https://localhost");
      await page.evaluate(() => {
        window.testLifecycle = [];
        for (const name of ["visibilitychange","whisper:mls-pause","whisper:mls-resume"]) {
          window.addEventListener(name,() => window.testLifecycle.push([name,document.visibilityState]));
        }
      });
    }
    await page.locator("#username").fill(email);
    await page.locator("#password").fill(secret);
    const response = page.waitForResponse(res => res.url() === (native ? "http://127.0.0.1:5000" : origin) + "/probe/directory");
    await button(page,"Sign in");
    assert.equal((await response).status(),200);
    await enter(page);
    if (automatic) return page;
    await page.getByLabel("Your device code").waitFor();
    assert.equal(await page.locator('[data-encryption="verify"]').count(),1);
    assert.equal(await page.locator("[data-mls-verified]").count(),0);
    assert.equal(await input(page).count(),0);
    return page;
  };
  for (const account of accounts) await login(account);
  const [a,b,c] = pages;
  const codes = automatic ? [] : await Promise.all(pages.map(p => p.getByLabel("Your device code").inputValue()));
  const [alice,bob] = codes;
  if (automatic) {
    for (const page of pages) await ready(page);
    await button(a,"Encryption devices");
    await button(b,"Encryption devices");
    const pin = await b.getByLabel("Bob device code",{exact:true}).inputValue();
    await button(b,"Encryption devices");
    await exact(a,"Verify identity").click();
    const compare = a.getByPlaceholder("Enter their code");
    await compare.fill("wrong");
    await button(a,"Compare codes");
    await a.locator('[data-encryption="mismatch"]').first().waitFor();
    assert.equal(await input(a).count(),0);
    await compare.fill(pin);
    await button(a,"Compare codes");
    await exact(a,"Identity verified on this device").waitFor();
    await button(a,"Encryption devices");
    await send(a,marker);
    await exact(b,marker).waitFor();
    await button(b,"Back to chats");
    await entry(b).getByText(marker).waitFor();
    assert.equal(await b.locator('[data-room^="mls-fixture-"]').count(),0);
    await enter(b);
    await exact(b,marker).waitFor();
    await button(b,"Encryption devices");
    await button(b,"Older messages · Read only");
    await exact(b,"Old history sample").waitFor();
    assert.equal(await input(b).count(),0);
    assert.equal(await b.locator("[data-mls-verified]").count(),0);
    await button(b,"Older messages · Read only · Return to private chat");
    await exact(b,marker).waitFor();
    console.log("PASS single linked home row and read-only older history round trip");
    console.log("PASS automatic setup UI, mismatch pause, manual verification, send, home preview and reopen");
  } else {
    const verify = async (page,key) => {
      if (group) {
        for (const [index,peer] of pages.entries()) if (page !== peer)
          await page.getByLabel(names[index]+" device code").fill(page === a && peer === b ? key : codes[index]);
      } else await page.getByLabel("Other device code").fill(key);
      await button(page,"Verify device");
    };
    await verify(a,alice);
    await a.getByRole("alert").filter({hasText:"Verification failed"}).waitFor();
    assert.equal(await input(a).count(),0);
    await button(a,"Retry");
    assert.equal(await a.getByLabel("Your device code").inputValue(),alice);
    await verify(a,bob);
    await ready(a);
    await verify(b,alice);
    await ready(b);
    if (group) {
      await verify(c,alice);
      await ready(c);
    }
    for (const page of pages) assert.equal(await page.locator("[data-mls-verified]").getAttribute("data-encryption"),"verified");
    console.log("PASS Firebase sign-in, chat entry, wrong code rejection, verified enrollment and encryption status");
  }
  if (!automatic && stress) {
    const {checkDurability} = await import("./durabilityCheck.mjs");
    await checkDurability({a,b,accounts,server,origin,marker,send,button,exact,input,enter,ready,checkStore,android,device,pages});
  } else if (!automatic && devices) {
    const [other,primary] = group || android ? [a,b] : [b,a];
    const toggle = page => button(page,group ? "Group members" : "Encryption devices");
    const history = marker+" before linking";
    await send(other,history);
    await exact(primary,history).waitFor();
    const name = marker+"-restore.txt";
    const original = Buffer.from(marker+" file contents");
    if (durable) {
      await other.locator('input[type=file][accept^="application/pdf"]').first().setInputFiles({name,mimeType:"text/plain",buffer:original});
      await other.getByLabel("File caption").fill(marker+" caption");
      await button(other,"Send");
      await primary.getByRole("button",{name:"Save "+name,exact:true}).waitFor();
    }
    await toggle(primary);
    const recovery = page => exact(page,"History recovery").click();
    await recovery(primary);
    const uploadRequest = primary.waitForRequest(r => r.url().includes("/probe/backup/") && r.method() === "PUT");
    await button(primary,"Create snapshot");
    const backup = await primary.getByLabel("Recovery code",{exact:true}).inputValue();
    recoverySecret = backup.split(".")[1];
    assert.equal(recoverySecret.length,43);
    const upload = await uploadRequest;
    inspect("snapshot request",[upload.url(),upload.headers(),upload.postData()]);
    assert.equal(await server.backups.countDocuments(),1);
    await button(primary,"Close recovery");
    await recovery(primary);
    const approve = async (actor,newPage,action) => {
      const pin = await newPage.getByLabel("Your device code").inputValue();
      assert.ok(!codes.includes(pin));
      const pending = newPage.waitForResponse(res => res.url().endsWith("/probe/admission"));
      await button(newPage,"Check approval");
      const headers = {Authorization:(await pending).request().headers().authorization};
      const get = path => fetch(origin+"/probe/"+path,{headers});
      assert.equal((await get("events")).status,403);
      assert.equal((await get("backup/"+backup.split(".")[0])).status,403);
      await button(actor,"Check requests");
      const inputCode = actor.getByLabel("Verify new device code");
      await inputCode.fill(alice);
      await button(actor,action);
      await actor.getByText(/Could not change devices/).waitFor();
      assert.equal(await input(newPage).count(),0);
      await inputCode.fill(pin);
      await button(actor,action);
      await inputCode.waitFor({state:"detached"});
      await button(newPage,"Check approval");
      for (const [index,name] of names.entries()) await newPage.getByLabel(name+" device code").fill(codes[index]);
      await button(newPage,"Verify device");
      await ready(newPage);
      assert.equal(await exact(newPage,history).count(),0);
      assert.equal((await get("events")).status,403);
      return get;
    };
    const linked = await login(accounts[group || android ? 1 : 0]);
    const asLinked = await approve(primary,linked,"Link device");
    await toggle(primary);
    await input(primary).fill(marker+" retained draft");
    await send(linked,marker+" linked");
    await exact(other,marker+" linked").waitFor();
    await exact(primary,marker+" linked").waitFor();
    assert.ok(await input(primary).inputValue() === marker+" retained draft");
    await checkStore(primary,0);
    if (durable) {
      await checkStore(linked,0);
      await restart(true);
      const db = backend("mongoose").connection;
      assert.equal(await db.collection("mls_probe_backup_files").countDocuments(),1);
      assert.equal((await server.media.deleteOne({room:server.room})).deletedCount,1);
      await linked.reload();
      await enter(linked);
      await ready(linked);
      await exact(linked,marker+" linked").waitFor();
      console.log("PASS MongoDB forced restart, relay reconstruction, durable roster, admissions and encrypted archive");
    }
    await toggle(linked);
    await recovery(linked);
    const recover = async value => {
      await linked.getByLabel("Enter recovery code").fill(value);
      await button(linked,"Recover history");
    };
    await recover(backup.slice(0,37)+randomBytes(32).toString("base64url"));
    await linked.getByText(/Snapshot unavailable/).waitFor();
    await recover(backup);
    await linked.getByLabel("Recovered history").getByText(history,{exact:true}).waitFor();
    if (durable) {
      const files = backend("mongoose").connection.collection("mls_probe_backup_files");
      const part = await files.findOne({},{promoteBuffers:true});
      assert.ok(part.expiresAt > new Date());
      const download = linked.waitForEvent("download");
      await button(linked,"Save recovered "+name);
      const {readFile} = await import("node:fs/promises");
      assert.ok((await readFile(await (await download).path())).equals(original));
      const damaged = Buffer.from(part.bytes);
      damaged[0] ^= 1;
      await files.updateOne({_id:part._id},{$set:{bytes:damaged}});
      await button(linked,"Save recovered "+name);
      await linked.getByText(/Snapshot unavailable/).waitFor();
      await files.updateOne({_id:part._id},{$set:{bytes:part.bytes}});
      console.log("PASS archived bytes match after original removal, corrupted archive file rejected");
    }
    await button(linked,"Close recovery");
    await toggle(linked);
    await linked.reload();
    await enter(linked);
    await ready(linked);
    await exact(linked,marker+" linked").waitFor();
    assert.equal(await exact(linked,history).count(),0);
    await send(other,marker+" after restart");
    await exact(linked,marker+" after restart").waitFor();
    await exact(primary,marker+" after restart").waitFor();
    console.log("PASS distinct device, manual approval, same-account delivery, draft isolation, read-only recovery, wrong code rejection and reload");
    if (android) await checkResume(primary,marker+" after restart");
    const replaceOriginal = !group || android;
    const [actor,retired] = replaceOriginal ? [linked,primary] : [primary,linked];
    await toggle(actor);
    actor.once("dialog",dialog => dialog.accept());
    await button(actor,"Revoke device");
    await retired.locator("[data-mls-verified]").waitFor({state:"detached"});
    if (durable) {
      await actor.getByRole("button",{name:"Revoke device"}).waitFor({state:"detached"});
      await restart(false);
      await actor.reload();
      await enter(actor);
      await ready(actor);
      await toggle(actor);
    }
    if (!replaceOriginal) {
      assert.equal((await asLinked("directory")).status,403);
      assert.equal((await asLinked("backup/"+backup.split(".")[0])).status,403);
    } else if (android) {
      const headers = {Authorization:upload.headers().authorization};
      assert.equal((await fetch(origin+"/probe/directory",{headers})).status,403);
      assert.equal((await fetch(origin+new URL(upload.url()).pathname,{headers})).status,403);
    } else {
      const rejected = retired.waitForResponse(res => res.url().endsWith("/probe/directory"));
      await retired.reload();
      const response = await rejected;
      assert.equal(response.status(),403);
      const headers = {Authorization:response.request().headers().authorization};
      assert.equal((await fetch(origin+"/probe/backup/"+backup.split(".")[0],{headers})).status,403);
    }
    await toggle(actor);
    await send(actor,marker+" after revocation");
    await exact(other,marker+" after revocation").waitFor();
    assert.equal(await exact(retired,marker+" after revocation").count(),0);
    console.log("PASS device revocation, denied directory and backup, continued messaging");
    if (durable) {
      await toggle(actor);
      await recovery(actor);
      await actor.getByLabel("Enter recovery code").fill(backup);
      await button(actor,"Recover history");
      actor.once("dialog",dialog => dialog.accept());
      await button(actor,"Delete snapshot");
      await actor.getByRole("button",{name:"Create snapshot"}).waitFor();
      assert.equal(await server.backups.countDocuments(),0);
      assert.equal(await backend("mongoose").connection.collection("mls_probe_backup_files").countDocuments(),0);
      await toggle(actor);
      console.log("PASS persisted revocation, archive expiry metadata and explicit deletion");
    }
    if (group && !android) {
      await exact(c,marker+" after revocation").waitFor();
      const d = await login(guest);
      await toggle(a);
      const asGuest = await approve(a,d,"Add Diana");
      assert.equal((await asGuest("backup/"+backup.split(".")[0])).status,404);
      await toggle(a);
      await send(d,marker+" invited");
      for (const page of [a,b,c]) await exact(page,marker+" invited").waitFor();
      await send(c,marker+" team");
      await exact(d,marker+" team").waitFor();
      assert.equal(await exact(d,marker+" after restart").count(),0);
      console.log("PASS verified group addition, post-join history only, account-scoped archive and four-party messaging");
    }
  } else if (automatic || process.argv.includes("--visuals")) {
    await checkMedia({a,b,c,marker,server,android,enter,ready});
  } else if (process.argv.includes("--stickers")) {
    const { checkStickers } = await import("./stickers.mjs");
    await checkStickers({a,b,c,server,marker,send,ready,button,checkStore});
  } else if (process.argv.includes("--giphy")) {
    await checkGiphy(a,b,marker,accounts[0].user.id,accounts[1].user.id);
  } else {
    const observeMotion = !android && process.argv.includes("--motion");
    if (observeMotion) for (const page of [a,b]) await page.evaluate(() => {
      const original = Element.prototype.animate;
      const ids = [];
      Element.prototype.animate = function (frames, options) {
        if (this.matches("[data-message-bubble]") && frames?.[0]?.translate)
          ids.push(this.closest("[data-message-id]").dataset.messageId);
        return original.call(this,frames,options);
      };
      window.finishObservation = () => {
        Element.prototype.animate = original;
        return [ids.length,new Set(ids).size];
      };
    });
    const reply = marker+" reply", edited = marker+" edited", queued = marker+" queued";
    await send(a,marker);
    await exact(b,marker).waitFor();
    await select(b,marker,"Reply");
    await send(b,reply);
    await exact(a,reply).waitFor();
    console.log("PASS bidirectional messaging and reply");
    await select(a,marker,"Edit message");
    await send(a,edited,"Save edit");
    await exact(b,edited).waitFor();
    await select(a,reply,"React 👍");
    await exact(b,"👍").waitFor();
    if (await a.getByLabel("Close selection").isVisible()) await button(a,"Close selection");
    await button(a,"Search messages");
    await a.getByLabel("Search loaded messages").fill("reply");
    await exact(a,"1/1").waitFor();
    await button(a,"Close search");
    console.log("PASS encrypted edits, reactions and local search");
    if (observeMotion) {
      for (const page of [a,b]) assert.deepEqual(await page.evaluate(() => window.finishObservation()), [2,2]);
      console.log("PASS exactly one entrance per live sent/received row on each device across acknowledgements and edits");
    }
    await select(a,reply,"Forward message");
    await button(a,"Forward");
    await b.getByText(reply,{exact:true}).nth(1).waitFor();
    await select(a,edited,"Delete message");
    await button(a,"Delete for everyone");
    await exact(b,"This message was deleted").waitFor();
    console.log("PASS confirmed forward and deletion");
    await a.evaluate(() => navigator.serviceWorker.ready.then(() => true));
    await a.context().setOffline(true);
    await a.reload();
    await enter(a);
    await ready(a);
    await exact(a,reply).waitFor();
    await send(a,queued);
    await exact(a,queued).waitFor();
    await input(a).fill(marker+" draft");
    await button(a,"Back to chats");
    await entry(a).waitFor();
    await a.reload();
    await enter(a);
    await ready(a);
    await exact(a,queued).waitFor();
    assert.ok(await input(a).inputValue() === marker+" draft");
    assert.equal(await exact(b,queued).count(),0);
    await button(a,"Back to chats");
    await entry(a).waitFor();
    await checkStore(a,1);
    server.dropNextAck();
    await a.context().setOffline(false);
    await exact(b,queued).waitFor();
    const queuedEvent = await server.events.findOne({sender:accounts[0].user.id},{sort:{_id:-1}});
    for (let i=0; attempts.get(queuedEvent.id).count < 2; i++) {
      assert.ok(i < 150,"No automatic retry after lost acknowledgement");
      await new Promise(resolve => setTimeout(resolve,100));
    }
    await send(b,marker+" home");
    await entry(a).getByText("1",{exact:true}).waitFor();
    await enter(a);
    await ready(a);
    await exact(a,marker+" home").waitFor();
    await a.waitForFunction(() => !document.querySelector('[role="alert"]'));
    assert.equal(await b.getByText(queued,{exact:true}).count(),1);
    assert.equal(await server.events.countDocuments(),8);
    assert.equal(attempts.size,8);
    await checkStore(a,0);
    await checkStore(b,0);
    if (android) await checkResume(b,queued);
    console.log("PASS offline reload, history, sealed pending send, identical lost-ack retry, draft, home reconnect and unread");
    await checkMedia({a,b,c,marker,server,android,enter,ready});
    if (android) {
      const name = marker+"-native.txt";
      await b.evaluate(({name,marker}) => {
        const input = document.querySelector('input[accept^="application/pdf"]');
        const files = new DataTransfer();
        files.items.add(new File([marker],name,{type:"text/plain"}));
        input.files = files.files;
        input.dispatchEvent(new Event("change",{bubbles:true}));
      },{name,marker});
      await button(b,"Send");
      const exported = a.waitForEvent("download");
      await button(a,"Save "+name);
      const {readFile} = await import("node:fs/promises");
      assert.ok((await readFile(await (await exported).path(),"utf8")) === marker);
      console.log("PASS WebView synthetic document encryption and browser byte comparison");
    }
    if (group) {
      await exact(c,queued).waitFor();
      await button(c,"Group members");
      assert.equal(await c.getByRole("button",{name:/^Remove /}).count(),0);
      await button(c,"Group members");
      await Promise.all([send(b,marker+" second"),send(c,marker+" third")]);
      await exact(a,marker+" second").waitFor();
      await exact(a,marker+" third").waitFor();
      await exact(b,marker+" third").waitFor();
      await exact(c,marker+" second").waitFor();
      if (!android) {
        await b.context().setOffline(true);
        await send(b,marker+" held");
      }
      await button(a,"Group members");
      a.once("dialog",dialog => dialog.accept());
      await button(a,"Remove Charlie");
      await a.getByRole("button",{name:"Remove Charlie"}).waitFor({state:"detached"});
      await c.locator("[data-mls-verified]").waitFor({state:"detached"});
      await button(a,"Group members");
      await send(a,marker+" rotated");
      if (!android) {
        await b.context().setOffline(false);
        await b.getByText(/Membership changed/).waitFor();
        assert.equal(await exact(a,marker+" held").count(),0);
      }
      await exact(b,marker+" rotated").waitFor();
      await send(b,marker+" confirmation");
      await exact(a,marker+" confirmation").waitFor();
      assert.equal(await server.events.countDocuments({target:accounts[2].user.id}),1);
      const response = c.waitForResponse(res => res.url() === origin + "/probe/directory");
      await c.reload();
      assert.equal((await response).status(),403);
      assert.equal(await input(c).count(),0);
      const doc = await server.media.findOne({});
      const headers = {Authorization:(await response).request().headers().authorization};
      assert.equal((await fetch(origin+"/probe/media/"+doc._id,{headers})).status,403);
      assert.equal((await fetch(origin+"/probe/events",{headers})).status,403);
      await a.reload();
      await enter(a);
      await ready(a);
      await exact(a,marker+" confirmation").waitFor();
      await send(a,marker+" restored");
      await exact(b,marker+" restored").waitFor();
      console.log("PASS three verified participants, concurrent senders, removal, epoch change and revoked directory");
    }
  }
  for (const page of pages) {
    inspect("web storage",await page.evaluate(() => JSON.stringify([localStorage,sessionStorage])));
    assert.ok(!await page.evaluate(() => !!window.openProbe));
  }
  const db = backend("mongoose").connection;
  for (const {name} of await db.db.listCollections().toArray())
    for (const doc of await db.collection(name).find().toArray()) inspect("mongo",doc);
  const active = stress && !android ? pages[1] : pages[0];
  await active.evaluate(() => window.dispatchEvent(new Event("whisper:session-ended")));
  await active.locator("[data-mls-verified]").waitFor({state:"detached"});
  assert.deepEqual([...leaks],[]);
  console.log("PASS session close and marker scans of MongoDB, browser logs, storage, REST and socket submissions");
} catch (error) {
  if (device && pages[1] && !pages[1].isClosed()) console.log("Lifecycle",await pages[1].evaluate(async () => ({
    state:document.visibilityState, events:window.testLifecycle, vault:await window.Capacitor.Plugins.MlsVault.ready(),
  })).catch(() => "unavailable"));
  if (devices) for (const page of pages) console.log("Screen",await page.evaluate(() => ({
    signedOut:!!document.querySelector("#username"),rooms:document.querySelectorAll("[data-room]").length,
    chat:!!document.querySelector("[data-mls-verified]"),alerts:document.querySelectorAll('[role="alert"]').length,
  })).catch(() => "closed"));
  if (!devices) for (const page of pages) if (!page.isClosed()) console.log("UI",await page.evaluate(() =>
    document.body.innerText.slice(-470)).catch(() => "closed").then(t => t.replaceAll(marker,"[marker]")));
  throw error;
} finally {
  await device?.close();
  await browser?.close();
  await server?.close();
  await auth?.close();
}
