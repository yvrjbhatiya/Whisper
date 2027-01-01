import assert from "node:assert/strict";
import {readdir} from "node:fs/promises";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";

const {chromium} = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE);
const dist = new URL("../../dist/",import.meta.url);
const worker = (await readdir(new URL("assets/",dist))).find(name=>/^mlsMediaWorker-.*\.js$/.test(name));
assert.ok(worker);
const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH,headless:true});
try {
  const page = await browser.newPage({serviceWorkers:"block",viewport:{width:390,height:780},
    isMobile:true,hasTouch:true,userAgent:"Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36"});
  await page.route("**/*",route=>{
    const url = new URL(route.request().url());
    if (url.origin === "https://fonts.googleapis.com") return route.fulfill({contentType:"text/css",body:""});
    if (url.origin !== "https://localhost") return route.abort();
    const file = new URL(url.pathname.slice(1) || "index.html",dist);
    assert.ok(file.href.startsWith(dist.href));
    return route.fulfill({path:fileURLToPath(file)});
  });
  await page.addInitScript(()=>{
    localStorage.setItem("whisperThemeMode","dark");
    window.violations=[];
    document.addEventListener("securitypolicyviolation",e=>window.violations.push([e.effectiveDirective,e.blockedURI]));
  });
  await page.goto("https://localhost/");
  await page.waitForSelector("#root input",{timeout:10000});
  assert.equal(await page.evaluate(()=>document.documentElement.classList.contains("dark")),true);
  const text = await page.evaluate(async name=>{
    const worker=new Worker("/assets/"+name,{type:"module"});
    const run=data=>new Promise((resolve,reject)=>{
      worker.onerror=()=>reject(Error("Worker failed"));
      worker.onmessage=({data})=>data.failed ? reject(Error("Codec failed")) : resolve(data);
      worker.postMessage(data);
    });
    const {ciphertext,descriptor}=await run({blob:new Blob(["synthetic media"])});
    const {bytes}=await run({blob:ciphertext,descriptor});
    worker.terminate();
    return new TextDecoder().decode(bytes);
  },worker);
  assert.equal(text,"synthetic media");
  assert.deepEqual(await page.evaluate(()=>window.violations),[]);
  await page.evaluate(()=>{
    const script=document.createElement("script");
    script.textContent="window.unexpectedScript = true";
    document.head.append(script);
    void fetch("https://unapproved.invalid/check").catch(()=>{});
  });
  await page.waitForFunction(()=>window.violations.length>=2,null,{timeout:3000});
  assert.equal(await page.evaluate(()=>Boolean(window.unexpectedScript)),false);
  assert.deepEqual(await page.evaluate(()=>window.violations.map(v=>v[0]).sort()),["connect-src","script-src-elem"]);
  console.log("PASS mobile release login, theme, worker encryption round trip, unapproved script and connection blocked");
} finally { await browser.close(); }
