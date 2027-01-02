import assert from "node:assert/strict";
import { build } from "esbuild";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import encodeQR from "qr";
import { exerciseTwoWay } from "./twoWay.mjs";

const require = createRequire(import.meta.url);
export async function exerciseBrowser({setHintOnly,users,room,url,db,accept,clearSource,automaticGroup,freshPair}) {
  const host = "https://whisper.invalid";
  const {chromium}=require(process.env.PLAYWRIGHT_MODULE);
  const {outputFiles:[worker]}=await build({absWorkingDir:process.cwd(),entryPoints:["./src/lib/mlsMediaWorker.js"],
    write:false,bundle:true,format:"esm"});
  const {outputFiles:[bundle]}=await build({absWorkingDir:process.cwd(),write:false,bundle:true,format:"esm",jsx:"automatic",
    loader:{".webp":"dataurl"},
    define:{"import.meta.env.MODE":JSON.stringify("production"),"import.meta.env.VITE_API_URL":JSON.stringify(host)},
    stdin:{contents:`
      import {startSession} from "./src/mls/runtime.js";
      import {createRoot} from "react-dom/client";
      import {createElement} from "react";
      import EncryptionRow from "./src/utility/EncryptionRow.jsx";
      import ContactPage from "./src/utility/ContactPage.jsx";
      import {ConfirmationContext} from "./src/lib/confirmation.js";
      window.showVerification=fromProfile=>{
        const entry=window.directory.rows.find(item=>window.directory.runtime.room(item.name)===window.client);
        const root=window.verificationRoot ??= createRoot(document.body.appendChild(document.createElement("div")));
        if(fromProfile) return root.render(createElement(ConfirmationContext.Provider,{value:async()=>false},
          createElement(ContactPage,{userId:entry.peer,viewer:{id:window.directory.owner},rooms:[],
            cached:{displayName:entry.displayName},room:fromProfile==="legacy" ? {isDirect:true,name:"old"} : undefined,
            verification:fromProfile==="legacy" ? null : {entry,runtime:window.client}})));
        root.render(createElement(EncryptionRow,{entries:[entry],directory:window.directory}));
      };
      import {listenForMlsUpdates} from "./src/lib/mlsDelivery.js";
      import {io} from "socket.io-client";
      window.start=startSession;
      window.attach=token=>{
        window.socket=io(location.origin,{auth:{token},transports:["polling"],autoConnect:false});
        window.detach=listenForMlsUpdates(window.directory,window.socket);
        window.socket.connect();
      };
    `,resolveDir:process.cwd()},
    external:["@hpke/chacha20poly1305","@hpke/dhkem-x448","@hpke/ml-kem","@hpke/hybridkem-x-wing",
      "@noble/curves/ed25519.js","@noble/curves/ed448.js","@noble/post-quantum/*"],
    plugins:[{name:"emulated-token",setup(b){
      b.onLoad({filter:/[\\/]lib[\\/]api\.js$/},()=>({contents:`
        export const apiFetch = async () => ({profile:{displayName:"Test contact"},groups:[]});
        export const apiRead = async () => [];
        export const authenticatedFetch = () => {throw new Error("Unexpected attachment request")};
      `}));
      b.onLoad({filter:/sessionToken\.js$/},()=>({contents:"export const currentSessionToken = async token => token;"}));
      b.onResolve({filter:/\/(mlsPlatform|deviceVault)\.js$/},args=>args.importer.endsWith("mlsSession.js")
        ? {path:"resume-test",namespace:"lifecycle"} : undefined);
      b.onLoad({filter:/.*/,namespace:"lifecycle"},()=>({resolveDir:process.cwd(),contents:`
        export {mlsOriginAllowed} from "./src/lib/mlsPlatform.js";
        export const nativeMls=!!window.androidTest;
        export const vault={ready:async()=>({available:!window.vaultLocked})};
      `}));
    }}]});
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
  const marker=randomUUID();
  let leaked=false;
  let sample, delayRead=0;
  try {
    const pages=[];
    const createPage=async user=>{
      const context=await browser.newContext({serviceWorkers:"block"});
      if (pages.length===1) await context.addInitScript(()=>{window.androidTest=true;});
      const page=await context.newPage();
      page.setDefaultTimeout(16000);
      await page.route("**/*",async route=>{
        const request=route.request(), target=new URL(request.url());
        if(target.origin!==host) return route.abort();
        if(target.pathname==="/") return route.fulfill({contentType:"text/html",body:'<script type="module" src="/client.js"></script>'});
        if(target.pathname==="/client.js") return route.fulfill({contentType:"text/javascript",body:bundle.text});
        if(target.pathname==="/mlsMediaWorker.js") return route.fulfill({contentType:"text/javascript",body:worker.text});
        if(target.pathname==="/pkg/matrix_sdk_crypto_wasm_bg.wasm") return route.fulfill({
          path:"node_modules/@matrix-org/matrix-sdk-crypto-wasm/pkg/matrix_sdk_crypto_wasm_bg.wasm",contentType:"application/wasm"});
        if(target.pathname==="/socket.io/") {
          const response=await fetch(url+target.pathname+target.search,{method:request.method(),
            headers:{"content-type":"text/plain;charset=UTF-8"},body:request.postDataBuffer()||undefined});
          return route.fulfill({status:response.status,body:await response.text(),contentType:"text/plain"});
        }
        if(!target.pathname.startsWith("/api/mls/v1/")) return route.abort();
        const body=request.postDataBuffer();
        if(body?.includes(marker)) leaked=true;
        const timing=sample;
        if (delayRead && target.pathname.endsWith("/events")) await new Promise(resolve=>setTimeout(resolve,delayRead));
        const start=performance.now();
        const response=await fetch(url+target.pathname.slice("/api/mls/v1".length)+target.search,{
          method:request.method(),headers:{authorization:request.headers().authorization,
            "content-type":request.headers()["content-type"] || "application/json"},body:body||undefined});
        if(timing && target.pathname.endsWith("/send")) {
          timing.toRelay=start-timing.start;
          timing.relay=performance.now()-start;
        }
        if(timing && target.pathname.endsWith("/events")) timing.reads++;
        return route.fulfill({status:response.status,body:Buffer.from(await response.arrayBuffer()),
          contentType:response.headers.get("content-type") || "application/json"});
      });
      await page.goto(host);
      return page;
    };
    if (process.argv.includes("--automatic")) {
      const {exerciseAutomatic}=await import("./automatic.mjs");
      await exerciseAutomatic({createPage,users,db});
      return;
    }
    if (!process.argv.includes("--groups-only")) {
    await exerciseTwoWay({createPage,db,...await freshPair()});
    if (process.argv.includes("--two-way-only")) return;
    for(const user of users.slice(0,2)){
      const page=await createPage(user);
      await page.evaluate(({room,owner,token})=>{
        window.labels={};
        window.stopSession=window.start({owner,currentToken:{current:token},locked:new Set(),setCounts(){},
          setLabels(next){window.labels=typeof next==="function"?next(window.labels):next;},
          apiRead:async path=>(await fetch(path,{headers:{authorization:"Bearer "+token}})).json(),
          setDirectory(dir){
            if(!dir?.runtime) return;
            window.directory=dir;
            window.client=dir.runtime.room(room);
            if(window.client) window.leave=window.client.open();
          }});
      },{owner:user.user.id,token:user.token,room});
      if (!pages.length) {
        await page.waitForFunction(()=>!!window.directory);
        assert.equal(await page.evaluate(()=>!!window.client),false);
        await page.evaluate(token=>window.attach(token),user.token);
        await page.waitForFunction(()=>window.socket.connected);
        await accept();
        await page.waitForFunction(()=>!!window.client);
        await page.evaluate(()=>{window.detach();window.socket.disconnect();});
        console.log("PASS pending DM unavailable until acceptance, then automatic socket directory refresh");
      }
      await page.waitForFunction(()=>["setup","ready"].includes(window.client?.snapshot().state));
      pages.push(page);
    }
    const [a,b]=pages;
    for(const page of pages) await page.waitForFunction(()=>window.client.snapshot().state==="ready");
    const peer=users[1].user.id;
    const code=await b.evaluate(id=>window.client.snapshot().pins[id],peer);
    assert.deepEqual(await a.evaluate(()=>window.client.snapshot().verifiedSession.checked),{});
    await exerciseVerification(a,b,code);
    assert.equal(await a.evaluate(id=>window.client.compare(id,"wrong"),peer),false);
    assert.equal(await a.evaluate(text=>window.client.send({type:"text",text}),marker),false);
    assert.equal(await a.evaluate(([id,value])=>window.client.compare(id,value),[peer,code]),true);
    console.log("PASS automatic first use, optional identity comparison and mismatch send block");
    await b.evaluate(token=>window.attach(token),users[1].token);
    await b.waitForFunction(()=>window.socket.connected);
    if (process.argv.includes("--timing")) {
      let count=0;
      for (const [delay,legacy] of [[0,true],[0,false],[80,true],[80,false]]) {
        delayRead=delay;
        setHintOnly(legacy);
        const samples=[];
        for (let n=0;n<10;n++) {
          const i=++count;
          const text=marker+i;
          await b.evaluate(text=>{
            window.arrived=new Promise(resolve=>{
              const off=window.client.subscribe(()=>{
                if(window.client.snapshot().rows.some(row=>row.authenticated && row.text===text)) {
                  off();
                  resolve(true);
                }
              });
            });
          },text);
          sample={start:performance.now(),reads:0};
          assert.equal(await a.evaluate(text=>window.client.send({type:"text",text}),text),true);
          await b.waitForFunction(()=>window.arrived,null,{timeout:8000});
          const elapsed=performance.now()-sample.start;
          assert.equal(await db.collection("mls_events").countDocuments({room}),i);
          samples.push([sample.toRelay,sample.relay,elapsed,sample.reads]);
          sample=null;
        }
        assert.equal(leaked,false);
        const median=key=>Math.round(samples.map(row=>row[key]).sort((a,b)=>a-b)[5]);
        console.log({delay,legacy},"Local 10 DM samples [to relay ms, relay including database ms, authenticated receive ms, event GETs]",JSON.stringify(samples.map(row=>row.map(Math.round))),"upper medians",[0,1,2,3].map(median));
        assert.equal(median(3),legacy ? 1 : 0);
      }
      delayRead=0;
      // A duplicate live hint must not replay the row. A corrupt next frame
      // must be ignored and recovered from the authenticated delta endpoint.
      const last=await db.collection("mls_events").findOne({room,seq:count});
      await b.evaluate(event=>{
        window.client.hint(event.id,event);
        const bad={...event,id:crypto.randomUUID(),wire:"invalid",seq:event.seq+1};
        window.client.hint(bad.id,bad);
      },{...last,_id:count.toString(16).padStart(24,"0")});
      assert.ok(await a.evaluate(text=>window.client.send({type:"text",text}),marker+" recovery"));
      await b.waitForFunction(text=>window.client.snapshot().rows.at(-1)?.text===text,marker+" recovery");
      assert.equal(await b.evaluate(()=>window.client.snapshot().rows.length),count+1);
      console.log("PASS duplicate and malformed live hint recovery");
      await a.evaluate(token=>window.attach(token),users[0].token);
      await a.waitForFunction(()=>window.socket.connected);
      let release, started;
      const hold=new Promise(resolve=>{release=resolve;});
      const uploading=new Promise(resolve=>{started=resolve;});
      await a.route("**/media/*",async route=>{
        started();
        await hold;
        await route.fallback();
      });
      try {
        assert.ok(await a.evaluate(text=>window.client.sendMedia({file:new File([text],"test.txt",{type:"text/plain"}),
          document:true,id:crypto.randomUUID(),command:{kind:"attachment"}}),marker));
        await Promise.race([uploading,new Promise((_,reject)=>setTimeout(()=>reject(Error("upload timeout")),5000))]);
        assert.ok(await a.evaluate(()=>window.client.send({type:"text",text:"after file"})));
        assert.ok(await b.evaluate(()=>window.client.send({type:"text",text:"during upload"})));
        await a.waitForFunction(()=>window.client.snapshot().rows.some(row=>row.authenticated && row.text==="during upload"),null,{timeout:5000});
      } finally { release(); }
      await b.waitForFunction(()=>window.client.snapshot().rows.at(-1)?.text==="after file");
      assert.equal(await b.evaluate(async()=>{
        const file=window.client.snapshot().rows.at(-2);
        return (await window.client.download(file)).text();
      }),marker);
      assert.equal(leaked,false);
      console.log("PASS receive during stalled upload, exact document recovery and ordered text");
      return;
    }
    await a.evaluate(()=>window.dispatchEvent(new Event("offline")));
    const sent=Array.from({length:3},(_,i)=>marker+i);
    for(const text of sent) assert.equal(await a.evaluate(text=>window.client.send({type:"text",text}),text),true);
    assert.equal(await db.collection("mls_events").countDocuments({room}),0);
    await a.evaluate(()=>window.stopSession());
    await a.reload();
    await a.evaluate(({owner,token,room})=>{
      window.start({owner,currentToken:{current:token},locked:new Set(),setCounts(){},
        apiRead:async path=>(await fetch(path,{headers:{authorization:"Bearer "+token}})).json(),
        setDirectory(dir){if(dir?.runtime){window.client=dir.runtime.room(room);window.client.open();}}});
    },{owner:users[0].user.id,token:users[0].token,room});
    await a.waitForFunction(()=>window.client?.snapshot().rows.filter(row=>!row.pendingState).length===3);
    assert.equal(await a.evaluate(id=>window.client.snapshot().verifiedSession.checked[id],peer),code);
    await b.waitForFunction(()=>window.client.snapshot().rows.length===3,null,{timeout:8000});
    assert.deepEqual(await b.evaluate(()=>window.client.snapshot().rows.map(row=>row.text)),sent);
    await a.waitForFunction(()=>window.client.snapshot().receipts?.some(r=>r.read===3 && r.delivered===3),null,{timeout:33000});
    console.log("PASS recipient read and delivery positions after encrypted offline replay");
    await b.evaluate(()=>window.socket.disconnect());
    const sendNext=async count=>{
      assert.equal(await a.evaluate(text=>window.client.send({type:"text",text}),marker+count),true);
      await a.waitForFunction(n=>window.client.snapshot().rows.filter(row=>!row.pendingState).length===n,count);
    };
    await sendNext(4);
    const echoed=await a.evaluate(()=>{
      const original=window.fetch;
      let reads=0;
      window.fetch=(...args)=>{
        if(String(args[0]).includes("/events?")) reads++;
        return original(...args);
      };
      const id=window.client.snapshot().rows.at(-1)._id;
      window.client.hint(id);
      return new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>{
        window.fetch=original;
        resolve(reads);
      })));
    });
    assert.equal(echoed,0);
    await b.evaluate(()=>{
      window.dispatchEvent(new CustomEvent("whisper:mls-push",{detail:{owner:window.directory.owner,
        source:window.directory.rows.find(r=>window.directory.runtime.room(r.name)===window.client).source}}));
    });
    await b.waitForFunction(()=>window.client.snapshot().rows.length===4,null,{timeout:5000});
    await sendNext(5);
    await b.waitForFunction(()=>window.client.snapshot().rows.length===5,null,{timeout:32000});
    assert.deepEqual(await b.evaluate(()=>window.client.snapshot().rows.map(row=>row.seq)),[1,2,3,4,5]);
    assert.equal(await db.collection("mls_events").countDocuments({room}),5);
    const original=await a.evaluate(async marker=>{
      const canvas=document.createElement("canvas");
      canvas.width=canvas.height=64;
      canvas.getContext("2d").fillText(marker,0,18);
      const blob=await new Promise(resolve=>canvas.toBlob(resolve,"image/png"));
      const file=new File([blob],marker+".png",{type:"image/png"});
      const sent=await window.client.sendMedia({file,id:crypto.randomUUID(),command:{kind:"attachment",text:marker}});
      if (!sent) throw new Error("Test photo did not enter the encrypted outbox");
      return Array.from(new Uint8Array(await file.arrayBuffer()));
    },marker);
    await a.waitForFunction(()=>window.client.snapshot().rows.some(row=>row.privateFile && !row.pendingState));
    await b.evaluate(()=>window.client.hint());
    await b.waitForFunction(()=>window.client.snapshot().rows.some(row=>row.privateFile));
    const received=await b.evaluate(async ()=>{
      const row=window.client.snapshot().rows.find(row=>row.privateFile);
      const thumb=await window.client.download(row,true);
      const file=await window.client.download(row);
      return {thumb:thumb.type,bytes:Array.from(new Uint8Array(await file.arrayBuffer()))};
    });
    assert.equal(received.thumb,"image/jpeg");
    assert.deepEqual(received.bytes,original);
    const files=await db.collection("mls_media").find({room},{promoteBuffers:true}).toArray();
    assert.equal(files.length,2);
    assert.ok(files.every(file=>!file.bytes.includes(Buffer.from(original)) && !file.bytes.includes(marker)));
    assert.equal(await db.collection("mls_events").countDocuments({room}),6);
    console.log("PASS encrypted browser photo and thumbnail through MLS API, exact recovered image bytes");
    let hold;
    const stalled=new Promise(resolve=>{hold=resolve;});
    let started;
    const waiting=new Promise(resolve=>{started=resolve;});
    const stall=async route=>{
      started();
      await stalled;
      await route.abort().catch(()=>{});
    };
    await b.route("**/events?after=*",stall,{times:1});
    try {
      await b.evaluate(()=>window.client.hint());
      await Promise.race([waiting,b.waitForTimeout(5000).then(()=>{throw new Error("No events request");})]);
      await b.evaluate(()=>window.dispatchEvent(new Event("offline")));
      await sendNext(7);
      await b.evaluate(()=>window.dispatchEvent(new Event("online")));
      await b.waitForFunction(()=>window.client.snapshot().rows.length===7,null,{timeout:6000});
    } finally { hold(); }
    await b.evaluate(()=>{window.leave();window.socket.connect();});
    await b.waitForFunction(()=>window.socket.connected);
    await sendNext(8);
    await b.evaluate(()=>{window.leave=window.client.open();});
    await b.waitForFunction(()=>window.client.snapshot().rows.length===8);
    await Promise.all(pages.map((page,i)=>page.evaluate(text=>window.client.send({type:"text",text}),marker+"-"+i)));
    await Promise.all(pages.map(page=>page.waitForFunction(()=>!window.client.snapshot().rows.some(r=>r.pendingState))));
    await a.evaluate(()=>window.client.hint());
    for(const page of pages) {
      await page.waitForFunction(()=>window.client.snapshot().rows.filter(r=>!r.pendingState).length===10);
      assert.deepEqual(await page.evaluate(()=>window.client.snapshot().rows.map(r=>r.seq)),[1,2,3,4,5,6,7,8,9,10]);
    }
    assert.equal(await db.collection("mls_events").countDocuments({room}),10);
    console.log("PASS stalled requests interrupted on network switch, chat reopen, concurrent sends and ordered recovery");
    await b.evaluate(()=>{
      window.socket.disconnect();
      window.dispatchEvent(new Event("whisper:mls-pause"));
      window.vaultLocked=true;
      window.dispatchEvent(new Event("whisper:mls-resume"));
    });
    await b.waitForFunction(()=>!window.directory.authorized && window.client.snapshot().state==="opening");
    assert.equal(await b.evaluate(()=>window.client.snapshot().rows.length),0);
    await b.evaluate(()=>{
      Object.defineProperty(navigator,"onLine",{configurable:true,value:false});
      window.vaultLocked=false;
    });
    await b.waitForFunction(()=>window.client.snapshot().state==="ready" && !window.client.snapshot().online);
    await b.evaluate(()=>{delete navigator.onLine;});
    await b.waitForFunction(()=>window.socket.connected && window.directory.authorized &&
      window.client.snapshot().online && window.client.snapshot().rows.length===10,null,{timeout:8000});
    await b.evaluate(()=>{
      window.dispatchEvent(new Event("whisper:mls-pause"));
      window.dispatchEvent(new Event("whisper:mls-resume"));
      window.dispatchEvent(new Event("whisper:mls-pause"));
      window.dispatchEvent(new Event("whisper:mls-resume"));
    });
    await b.waitForFunction(()=>window.client.snapshot().online && window.client.snapshot().rows.length===10);
    await b.exposeFunction("clearSource",clearSource);
    await sendNext(11);
    await b.waitForFunction(()=>window.client.snapshot().rows.length===11,null,{timeout:5000});
    await b.evaluate(async()=>{
      window.leave();
      await window.client.deleteForMe(window.clearSource);
    });
    assert.equal(await b.evaluate(room=>window.labels[room].hiddenFromHome,room),true);
    await b.evaluate(()=>{window.leave=window.client.open();});
    await b.waitForFunction(()=>window.client.snapshot().state==="ready");
    assert.equal(await b.evaluate(()=>window.client.snapshot().rows.length),0);
    await b.waitForFunction(room=>window.labels[room]===null,room);
    await b.evaluate(async()=>{
      window.leave();
      await window.client.deleteForMe(window.clearSource);
    });
    await sendNext(12);
    await b.waitForFunction(({room,text})=>window.labels[room]?.text===text,{room,text:marker+"12"});
    await b.evaluate(()=>{window.leave=window.client.open();});
    await b.waitForFunction(()=>window.client.snapshot().state==="ready");
    assert.deepEqual(await b.evaluate(()=>window.client.snapshot().rows.map(r=>r.seq)),[12]);
    assert.equal(await a.evaluate(()=>window.client.snapshot().rows.length),12);
    console.log("PASS delete for me, reopen empty, fresh encrypted message restores Home, peer history retained");
    console.log("PASS simulated Android vault delay, missed online event, socket restoration and rapid foreground switches");
    await b.evaluate(()=>window.detach());
    await b.reload();
    await b.evaluate(({owner,room,token})=>{
      Object.defineProperty(navigator,"onLine",{configurable:true,value:false});
      window.labels={};
      window.stopSession=window.start({owner,locked:new Set(),currentToken:{current:token},
        setDirectory(dir){window.directory=dir;},setCounts(){},
        setLabels(next){window.labels=typeof next==="function"?next(window.labels):next;},
        apiRead:async()=>{window.triedNetwork=true;throw new Error("Offline");}});
    },{owner:users[1].user.id,room,token:users[1].token});
    await b.waitForFunction(({room,text})=>window.labels[room]?.text===text,{room,text:marker+"12"},{timeout:10000});
    await b.evaluate(room=>{window.client=window.directory.runtime.room(room);window.client.open();},room);
    await b.waitForFunction(()=>window.client.snapshot().state==="ready");
    assert.deepEqual(await b.evaluate(()=>window.client.snapshot().rows.map(r=>r.seq)),[12]);
    assert.equal(await b.evaluate(()=>!!window.triedNetwork),false);
    console.log("PASS encrypted last message restored on offline startup before opening any conversation");
    for (const page of pages) await page.context().close();
    console.log("PASS two Edge contexts, three ordered offline sends after reload, Socket.IO hints, simulated foreground push and automatic missed-hint recovery");
    }
    const {name,dms,add}=await automaticGroup();
    const groupPages=[];
    const members=users.map(u=>u.user.id);
    async function startMember(user,existing) {
      const page=existing || await createPage(user);
      if (!existing) page.on("pageerror",e=>console.log("Group fixture",e.message));
      await page.evaluate(({owner,token,dms,name})=>{
        window.group=()=>window.directory?.runtime?.room(name);
        window.direct=(i=1)=>window.directory?.runtime?.room(dms[i-1]);
        window.stopSession=window.start({owner,locked:new Set(),currentToken:{current:token},setCounts(){},
          apiRead:async path=>{
            const directory=await (await fetch(path,{headers:{authorization:"Bearer "+token}})).json();
            directory.rows=directory.rows.filter(row=>[...dms,name].includes(row.room));
            return directory;
          },
          setDirectory(dir){
            if(!dir?.runtime) return;
            window.detach?.();
            window.socket?.disconnect();
            window.directory=dir;
            window.attach(token);
          }});
      },{owner:user.user.id,token:user.token,name,dms});
      await page.waitForFunction(()=>window.socket?.connected);
      if (!existing) groupPages.push(page);
    }
    for (const user of users.slice(0,3)) await startMember(user);
    const [owner,late,original]=groupPages;
    const invite = async i=>owner.evaluate(args=>window.directory.runtime.memberAdded(...args),await add(i));
    for(const page of [owner,original]) await page.waitForFunction(()=>window.group()?.snapshot().verifiedSession?.epoch===1);
    for(const page of [owner,late]) await page.waitForFunction(()=>window.direct()?.snapshot().verifiedSession?.epoch===1);
    console.log("PASS group enrollment from Home without opening the group or entering a code");
    const lateId=members[1];
    const correctCode=await owner.evaluate(id=>window.direct().snapshot().pins[id],lateId);
    assert.equal(await owner.evaluate(id=>window.direct().compare(id,"wrong",window.direct().snapshot().verifiedSession),lateId),false);
    await invite(1);
    await owner.waitForFunction(()=>window.directory.rows.find(row=>row.group)?.group.members.length===3);
    await late.waitForFunction(()=>!!window.group());
    await late.evaluate(()=>window.group().open());
    await late.waitForFunction(()=>window.group().snapshot().state==="setup");
    assert.equal(await late.evaluate(()=>window.group().send({type:"text",text:"blocked"})),false);
    assert.equal(await owner.evaluate(id=>window.direct().snapshot().verifiedSession.mismatch[id],lateId),true);
    assert.equal(await owner.evaluate(()=>window.group().snapshot().verifiedSession.epoch),1);
    assert.equal(await owner.evaluate(([id,value])=>window.direct().compare(id,value,window.direct().snapshot().verifiedSession),[lateId,correctCode]),true);
    console.log("PASS incorrect personal-chat code blocks group approval until corrected");
    await late.waitForFunction(()=>window.group()?.snapshot().state==="ready");
    for(const page of [owner,original]) {
      await page.evaluate(()=>window.group().open());
      await page.waitForFunction(()=>window.group()?.snapshot().verifiedSession?.epoch===2);
    }
    assert.equal(await late.evaluate(text=>window.group().send({type:"text",text}),marker),true);
    for(const page of [owner,original]) await page.waitForFunction(text=>window.group().snapshot().rows.some(r=>r.text===text),marker);
    for(const page of [owner,late]) {
      await page.evaluate(()=>window.direct().open());
      await page.waitForFunction(()=>window.direct().snapshot().state==="ready");
      assert.equal(await page.evaluate(()=>window.direct().snapshot().rows.length),0);
    }
    assert.equal(leaked,false);
    console.log("PASS owner-approved later addition over existing direct session, rotation, encrypted delivery and no visible DM");
    await invite(3);
    await invite(4);
    await owner.waitForFunction(()=>window.directory.rows.find(row=>row.group)?.group.members.length===5);
    await owner.evaluate(()=>{window.group().open();});
    await owner.waitForFunction(()=>window.group().snapshot().state==="ready");
    assert.equal(await owner.evaluate(()=>window.group().send({type:"text",text:"too early"})),false);
    await owner.reload();
    await startMember(users[0],owner);
    for(const user of users.slice(3)) await startMember(user);
    for(const page of groupPages) {
      await page.waitForFunction(()=>window.group()?.snapshot().verifiedSession?.epoch===4);
      assert.equal(await page.evaluate(()=>!!window.group().snapshot().verifiedSession.changed),false);
      await page.evaluate(()=>window.group().open());
      await page.waitForFunction(()=>window.group().snapshot().state==="ready");
    }
    const final=marker+"-five";
    assert.equal(await groupPages[4].evaluate(text=>window.group().send({type:"text",text}),final),true);
    for(const page of groupPages) await page.waitForFunction(text=>window.group().snapshot().rows.some(r=>r.text===text),final);
    for(const page of groupPages.slice(3)) assert.equal(await page.evaluate(text=>window.group().snapshot().rows.some(r=>r.text===text),marker),false);
    assert.equal(leaked,false);
    console.log("PASS four accepted DMs, two offline additions across owner reload, five-way automatic encrypted group delivery and restricted prior history");
  } finally { await browser.close(); }
}

async function exerciseVerification(a,b,code) {
  await a.evaluate(()=>window.leave());
  for (const page of [a,b]) {
    await page.setViewportSize({width:360,height:720});
    if (page===a) {
      await page.evaluate(()=>window.showVerification("legacy"));
      await page.getByText(/Legacy chat.*readable by the server/).waitFor();
      await page.getByText("Tap to verify",{exact:true}).click();
      await page.getByText(/no encrypted session to verify/).waitFor();
      assert.equal(await page.getByText("Scan a QR code").count(),0);
      await page.getByRole("button",{name:"Back",exact:true}).click();
    }
    await page.evaluate(fromProfile=>window.showVerification(fromProfile),page===a);
    if (page===a) {
      const bio = page.locator("section").filter({has:page.getByText("Bio",{exact:true})});
      await bio.getByText("Message encryption",{exact:true}).waitFor();
      await bio.locator('[data-encryption="verified"]').waitFor();
      const settings = page.locator("section").filter({has:page.getByText("Chat settings",{exact:true})});
      const verify = settings.getByRole("button",{name:/Encryption\s*Tap to verify$/});
      await verify.getByText("Tap to verify",{exact:true}).waitFor();
      assert.equal(await verify.locator("svg").count(),2);
      assert.equal(await page.getByText("Encryption",{exact:true}).count(),1);
    }
    await page.getByText(/Tap to verify/).click();
    await page.getByText("End-to-end encryption is active").waitFor();
    await page.getByText(/Keys checked on this device/).waitFor();
    await page.getByText("Scan a QR code",{exact:true}).click();
  }
  const qr = page=>page.getByAltText("Your public device QR code").getAttribute("src");
  const own=await qr(a), other=await qr(b);
  assert.notEqual(own,other);
  await a.evaluate(()=>{
    Object.defineProperty(navigator,"mediaDevices",{configurable:true,value:{
      getUserMedia:()=>Promise.reject(new Error("denied"))
    }});
  });
  await a.getByText("Open camera").click();
  await a.getByText(/Camera unavailable/).waitFor();
  const wrongChat=encodeQR(JSON.stringify(["whisper-device-v1","another-room",
    await b.evaluate(()=>window.client.snapshot().verifiedSession.device),code]),"data-url",{scale:5});
  for (const src of [own,wrongChat,other]) {
    await a.evaluate(async url=>{
      const image=new Image();
      image.src=url;
      await image.decode();
      const canvas=document.createElement("canvas");
      canvas.width=canvas.height=480;
      const ctx=canvas.getContext("2d");
      ctx.fillStyle="white";
      ctx.fillRect(0,0,480,480);
      navigator.mediaDevices.getUserMedia=async()=>{
        const stream=window.testStream=canvas.captureStream(10);
        const draw=()=>{
          if (!stream.active) return;
          ctx.drawImage(image,40,40,400,400);
          setTimeout(draw,100);
        };
        draw();
        return stream;
      };
    },src);
    await a.getByText("Open camera").click();
    await a.getByText(src===other ? "Device code verified." : /Scan the selected device/).waitFor();
    assert.equal(await a.evaluate(()=>window.testStream.getTracks()[0].readyState),"ended");
  }
  await a.evaluate(()=>window.__whisperCloseEncryption());
  await a.getByText("Device identities verified").waitFor();
  await a.getByText("Compare device codes").click();
  await a.getByRole("textbox").fill(code);
  await a.getByText("Compare codes",{exact:true}).click();
  await a.getByText("Device code verified.").waitFor();
  for (const page of [a,b]) {
    await page.getByRole("button",{name:"Back",exact:true}).click();
    await page.getByRole("button",{name:"Back",exact:true}).click();
    await page.getByRole("dialog").waitFor({state:"detached"});
  }
  await a.getByText("Chat settings",{exact:true}).waitFor();
  assert.equal(await a.evaluate(()=>window.client.snapshot().state),"opening");
  await a.evaluate(()=>{window.leave=window.client.open();});
  await a.waitForFunction(()=>window.client.snapshot().state==="ready");
  console.log("PASS verification without opening history, camera denial, wrong device and room, QR roundtrip, camera cleanup, manual codes and Back");
}
