const assert = require("node:assert/strict");
const { createServer } = require("vite");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright-core");

function mockAndroid(navigation) {
  const photoData = navigation?.photoData;
  if (photoData) navigation = 0;
  window.CapacitorCustomPlatform = { name: "android" };
  window.keyboardEvents = {};
  window.Capacitor = {
    PluginHeaders: [{ name: "Keyboard", methods: ["show", "hide", "addListener", "removeListener"]
      .map(name => ({ name, rtype: name === "addListener" ? "callback" : "promise" })) }],
    nativePromise: async (plugin, method, options) => {
      if (plugin === "ComposerInsets") return { enabled: options.enabled, navigation, keyboard: 0 };
    },
    nativeCallback(plugin, method, options, callback) {
      window.keyboardEvents[options.eventName] = callback;
      return options.eventName;
    },
  };
  if (navigation) window.Capacitor.PluginHeaders.push({
    name: "ComposerInsets", methods: [{ name: "configure", rtype: "promise" }],
  });
  if (photoData) {
    window.access = "none";
    window.pages = [];
    window.Capacitor.PluginHeaders.push({name:"RecentPhotos",methods:["allow","list","albums","thumbnail"].map(name=>({name,rtype:"promise"}))});
    window.Capacitor.convertFileSrc=uri=>uri.replace("content:/",location.origin+"/_capacitor_content_");
    const original = window.Capacitor.nativePromise;
    window.Capacitor.nativePromise=async (plugin,method,options)=>{
      if(plugin!=="RecentPhotos") return original(plugin,method,options);
      if(method==="allow") return {access:window.access};
      const item = i => ({id:String(42+i),type:"image/png",size:atob(photoData).length,name:i+".png"});
      const video = {...item(500),type:"video/mp4",duration:76000,name:"clip.mp4",size:4000000};
      if(method==="albums") return {albums:[
        {id:"recent",name:"Recents",count:127,cover:item(0)},
        {id:"-23",name:"Camera",count:125,cover:item(1)},
        {id:"videos",name:"Videos",count:1,cover:video},
      ]};
      if(method==="list") {
        if(window.access==="none") return {access:"none",photos:[]};
        const {album,cursor} = options;
        window.pages.push([album,cursor]);
        const start = Number(cursor);
        if(album==="videos") return {access:window.access,photos:[video],next:""};
        const total = album==="-23" ? 125 : 127;
        const length = Math.min(total-start,48);
        return {access:window.access,photos:Array.from({length},(_,i)=>item(i+start+(album==="-23"?1:0))),
          next:start+length<total ? String(start+length) : ""};
      }
      if(method==="thumbnail") return {data:photoData};
    };
  }
}

async function exerciseOverlay(browser, url, navigation) {
  const page = url ? await browser.newPage({ viewport: { width: 390, height: 810 }, isMobile: true, hasTouch: true })
    : (await bundledFixture(browser)).page;
  if (!url) await page.setViewportSize({width:390,height:810});
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.addInitScript(mockAndroid, navigation);
  await page.goto(url || "https://whisper.invalid/?composer", { waitUntil: "commit" });
  const slot = page.locator('.composer-slot[data-overlay="true"]');
  const field = page.getByLabel("Message", { exact: true });
  const click = name => page.getByRole("button", { name, exact: true }).click();
  const event = type => page.evaluate(([name, h]) => {
    window.keyboardEvents["keyboard" + name]({ keyboardHeight: name.endsWith("Show") ? h : 0 });
  }, [type, 345]);
  const space = () => slot.evaluate(el => el.clientHeight);
  const top = () => field.evaluate(el => el.getBoundingClientRect().top);
  const ready = async () => {
    await slot.waitFor({ state: "attached", timeout: 90000 }).catch(error => {
      throw errors.length ? new Error(errors.join("\n"), { cause: error }) : error;
    });
    await page.evaluate(n => document.documentElement.style.setProperty("--safe-bottom", n + "px"), navigation);
  };
  await ready();
  await page.locator(".epr-category-nav").waitFor({ state: "attached" });
  const resting = await top();
  await field.click();
  await event("WillShow");
  const anchor = resting - (345 - navigation);
  assert.equal(await slot.evaluate(el => getComputedStyle(el).transitionProperty), "height");
  await click("Insert emoji");
  await event("WillHide");
  await event("DidHide");
  assert.equal(await top(), anchor, "First switch before the keyboard finishes opening");
  const timeline = page.locator(".message-timeline");
  assert.ok(await timeline.evaluate(el => el.scrollHeight - el.scrollTop - el.clientHeight < 3));
  assert.equal(await page.locator(".motion-latest").getAttribute("data-visible"), "false");
  const grip = slot.locator(".composer-grip");
  const pullPicker = async (distance, cancel = false) => {
    const rect = await grip.boundingBox();
    const touch = await page.context().newCDPSession(page);
    const point = dy => [{x:rect.x + rect.width/2,y:rect.y + rect.height/2 + dy}];
    const initial = await space();
    await touch.send("Input.dispatchTouchEvent", {type:"touchStart",touchPoints:point(0)});
    for (let i = 1; i <= 4; i++) {
      await touch.send("Input.dispatchTouchEvent", {type:"touchMove",touchPoints:point(distance*i/4)});
    }
    await page.evaluate(() => new Promise(requestAnimationFrame));
    assert.ok(Math.abs(await space() - (initial - distance)) < 2, "handle follows finger");
    await touch.send("Input.dispatchTouchEvent", {type:cancel ? "touchCancel" : "touchEnd",touchPoints:[]});
    await touch.detach();
    await slot.evaluate(el => Promise.allSettled(el.getAnimations().map(a => a.finished)));
  };
  await pullPicker(-108,true);
  assert.equal(await top(),anchor);
  await pullPicker(-108);
  const expanded = await space();
  assert.ok(expanded > 500 && expanded < 590);
  for (const name of ["GIF","Stickers","Emoji"]) {
    await click(name);
    assert.equal(await space(),expanded);
    assert.ok(await timeline.evaluate(el => el.scrollHeight - el.scrollTop - el.clientHeight < 3));
  }
  await pullPicker(112);
  assert.equal(await top(),anchor);
  await pullPicker(-100);
  assert.equal(await page.evaluate(() => window.__whisperCloseComposerPicker()),true);
  await page.waitForFunction(h => document.querySelector(".composer-slot").clientHeight === h,345-navigation);
  await slot.evaluate(el => Promise.allSettled(el.getAnimations().map(a => a.finished)));
  assert.equal(await top(),anchor);
  await click("Open attachments");
  await pullPicker(-110);
  assert.ok(await space() >= expanded);
  await slot.getByRole("button",{name:"Collapse attachments"}).waitFor();
  await pullPicker(110);
  assert.equal(await top(),anchor);
  await click("Insert emoji");
  console.log("PASS attachment and emoji grip expansion, cancellation, tab switching, anchoring, collapse and Back", navigation);
  if (navigation === 24) {
    const touch = await page.context().newCDPSession(page);
    const swipe = async (selector, direction, next) => {
      const box = await page.locator(selector).boundingBox();
      const point = fraction => ({ x: box.x + box.width * (.5 + direction * (.36 - .72 * fraction)), y: box.y + box.height / 2 });
      const input = (type, touchPoints) => touch.send("Input.dispatchTouchEvent", { type, touchPoints });
      await input("touchStart", [point(0)]);
      for (let i = 1; i <= 6; i++) await input("touchMove", [point(i / 6)]);
      await input("touchEnd", []);
      await page.waitForFunction(name => {
        const pager = document.querySelector(".picker-pages");
        const tab = [...document.querySelectorAll(".composer-segments button")].findIndex(el => el.getAttribute("aria-label") === name);
        return document.querySelector('.composer-segments [aria-pressed="true"]').getAttribute("aria-label") === name &&
          Math.abs(pager.scrollLeft - pager.clientWidth * tab) <= 1;
      }, next, { timeout: 5000 }).catch(async error => {
        const metrics = await page.locator(".picker-pages").evaluate(el => ({
          left: el.scrollLeft, width: el.clientWidth, total: el.scrollWidth, active: document.querySelector('.composer-segments [aria-pressed="true"]')?.ariaLabel,
        }));
        throw new Error("Swipe to " + next + " failed " + JSON.stringify(metrics), { cause: error });
      });
      assert.equal(await top(), anchor);
    };
    await swipe(".picker-pages", 1, "GIF");
    await swipe(".composer-segments", 1, "Stickers");
    await swipe(".picker-pages", -1, "GIF");
    await swipe(".picker-pages", -1, "Emoji");
    await swipe(".composer-segments", 1, "GIF");
    await swipe(".composer-segments", -1, "Emoji");
    await touch.detach();
  }
  await click("Show keyboard");
  await event("WillShow");
  await event("DidShow");
  for (const toggle of ["Insert emoji", "Open attachments"]) {
    await click(toggle);
    for (const type of ["WillHide", "DidHide"]) {
      await event(type);
      assert.equal(await top(), anchor);
    }
    await click(toggle === "Insert emoji" ? "Show keyboard" : toggle);
    for (const type of ["WillShow", "DidHide", "DidShow"]) {
      await event(type);
      assert.equal(await top(), anchor);
    }
  }
  await click("Insert emoji");
  await event("WillHide");
  await click("Show keyboard");
  await event("DidHide");
  assert.equal(await top(), anchor);
  await event("WillShow");
  await event("DidShow");
  await click("Insert emoji");
  await event("WillHide");
  await event("DidHide");
  await click("Search emoji");
  await event("WillShow");
  await event("DidShow");
  assert.equal(await space(), 345 - navigation + 120);
  await click("Back to picker");
  await event("WillHide");
  await event("DidHide");
  assert.equal(await top(), anchor);
  await click("Show keyboard");
  await event("WillShow");
  await event("DidShow");
  await event("WillHide");
  assert.equal(await slot.evaluate(el => getComputedStyle(el).transitionProperty), "height");
  await event("DidHide");
  await slot.evaluate(el => Promise.allSettled(el.getAnimations().map(a => a.finished)));
  assert.equal(await top(), resting);
  await field.fill("test ❤️");
  await click("Send message");
  await page.waitForFunction(() => JSON.parse(localStorage.getItem("whisper:picker:fixture"))?.emoji.includes("2764-fe0f"));
  await page.reload({ waitUntil: "commit" });
  await ready();
  await click("Insert emoji");
  await slot.evaluate(el => Promise.allSettled(el.getAnimations().map(a => a.finished)));
  assert.equal(await top(), anchor);
  assert.equal(await page.evaluate(() => innerHeight), 810);
  await page.locator(".emoji-grid").getByText("Recents", { exact: true }).waitFor();
  await click("GIF");
  await page.evaluate(() => { window.failPickerSend = true; });
  await click("Send hello GIF");
  await page.waitForFunction(() => window.lastPickerFile?.mime === "image/gif");
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem("whisper:picker:fixture")).gif), []);
  assert.deepEqual(errors, []);
  await page.close();
  console.log("Stable composer with simulated Android navigation inset", navigation);
}

async function exercise(browser, url, width, height, ime, dark, reduce) {
  const page = await browser.newPage({
    viewport: { width, height }, isMobile: width < 1000, hasTouch: width < 1000,
    reducedMotion: reduce ? "reduce" : "no-preference",
  });
  page.setDefaultTimeout(20000);
  const snapshot = async (label) => {
    if (process.env.COMPOSER_SCREENSHOTS) await page.locator(".composer").screenshot({ path: process.env.COMPOSER_SCREENSHOTS + "/" + label + width + ".png" });
  };
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  if (width === 390) await page.addInitScript(mockAndroid);
  await page.goto(url, { waitUntil: "commit", timeout: 45000 });
  await page.locator(".composer").waitFor({ timeout: 120000 });
  await page.evaluate(enabled => document.documentElement.classList.toggle("dark", enabled), dark);
  const field = page.getByLabel("Message", { exact: true });
  const click = name => page.getByRole("button", { name, exact: true }).click();
  const timeline = page.locator(".message-timeline");
  const slot = page.locator(".composer-slot");
  const space = () => slot.evaluate(el => el.clientHeight);
  const top = () => field.evaluate(el => el.getBoundingClientRect().top);
  const gap = () => timeline.evaluate(el => el.scrollHeight - el.scrollTop - el.clientHeight);
  const event = name => page.evaluate(([type, keyboardHeight]) => {
    window.keyboardEvents?.["keyboard" + type]?.({ keyboardHeight });
  }, [name, ime]);
  const resize = async (show, stale = false) => {
    if (!ime) return;
    await event(show ? "WillShow" : "WillHide");
    if (stale) await event("DidHide");
    await page.setViewportSize({ width, height: show ? height - ime : height });
    await event(show ? "DidShow" : "DidHide");
  };
  const settle = () => slot.evaluate(async el => {
    await new Promise(requestAnimationFrame);
    await Promise.allSettled(el.getAnimations({ subtree: true }).map(animation => animation.finished));
    await new Promise(requestAnimationFrame);
  });
  try {
    await field.waitFor({ timeout: 45000 });
  } catch (error) {
    if (errors.length) throw new Error(errors.join("\n"), { cause: error });
    throw error;
  }
  await settle();
  assert.equal(await field.evaluate(el => el === document.activeElement), false);
  await field.evaluate(el => { window.originalComposer = el; });
  assert.equal(await space(), 0);
  await field.fill("abcDEFghi");
  await field.evaluate(el => el.setSelectionRange(3, 6));
  await resize(true);
  await settle();
  const anchor = await top();
  await click("Insert emoji");
  if (ime) assert.equal(await space(), 0);
  await resize(false);
  const search = page.locator(".emoji-search input");
  await page.locator(".epr-category-nav").waitFor();
  await settle();
  if (ime) assert.ok(Math.abs(anchor - await top()) < 2);
  const handoffGap = await gap();
  assert.ok(Math.abs(handoffGap) < 3, `Bottom gap after handoff at ${width}px was ${handoffGap}px`);
  assert.equal(await search.count(), 0);
  await snapshot("grid");
  await click("Search emoji");
  await search.waitFor();
  assert.equal(await search.evaluate(el => el === document.activeElement), true);
  await search.fill("smile");
  await resize(true);
  const results = page.locator(".emoji-results");
  await results.locator("button").first().waitFor();
  assert.equal(await results.locator("div").first().evaluate(el => getComputedStyle(el).animationName), reduce ? "none" : "emoji-matches-in");
  await settle();
  assert.ok(await space() <= 120);
  assert.ok(await results.evaluate(el => el.clientHeight >= 48 && el.scrollHeight === el.clientHeight));
  assert.equal(await results.evaluate(el => new Set(Array.from(el.querySelectorAll("button"), b => b.offsetTop)).size), 1);
  assert.ok(await results.evaluate(el => el.scrollWidth > el.clientWidth));
  await results.evaluate(el => { el.scrollLeft = el.scrollWidth; });
  await settle();
  await search.fill("apple");
  await results.getByRole("button", {name: /Insert red apple/i}).waitFor();
  assert.equal(await results.evaluate(el => el.scrollLeft), 0);
  await search.fill("smile");
  await results.locator("button").first().waitFor();
  assert.equal(await results.getByRole("button", { name: /sticker/ }).count(), 0);
  await settle();
  await snapshot("find");
  await results.locator("button").first().click();
  await resize(false);
  await settle();
  assert.match(await field.inputValue(), /^abc.+ghi$/);
  await click("Back to picker");
  await click("Backspace");
  assert.equal(await field.inputValue(), "abcghi");
  await click("GIF");
  assert.equal(await page.getByText("Choose GIFs").count(),0);
  await click("Search GIFs");
  await search.fill("party");
  await click("Send yay GIF");
  await page.waitForFunction(() => window.lastPickerFile?.mime === "image/gif");
  assert.deepEqual(await page.evaluate(() => window.lastPickerFile.header), [71,73,70,56,57,97]);
  await click("Back to picker");
  await page.locator('section[aria-label="Recents"]').getByRole("button", { name: "Send yay GIF" }).waitFor();
  await click("Stickers");
  await click("Send 😀 sticker");
  await page.waitForFunction(() => window.lastPickerFile?.mime === "image/png");
  assert.deepEqual(await page.evaluate(() => window.lastPickerFile.header), [137,80,78,71,13,10]);
  assert.equal(await field.inputValue(), "abcghi");
  await click("Search stickers");
  await search.fill("heart");
  await click("Send ❤️ sticker");
  assert.equal(await page.evaluate(() => window.__whisperCloseComposerPicker()), true);
  await page.getByRole("button", { name: "Send 😀 sticker" }).first().waitFor();
  await click("Open attachments");
  await click("Insert emoji");
  await settle();
  await click("Show keyboard");
  if (ime) assert.equal(await space(), ime);
  if (ime) {
    await event("WillShow");
    await page.setViewportSize({ width, height: height - Math.round(ime / 2) });
    await settle();
    assert.ok(Math.abs(await top() - anchor) < 3, "Composer moved during a partial IME handoff");
  }
  await resize(true, true);
  await settle();
  assert.equal(await space(), 0);
  assert.equal(await field.evaluate(el => el === document.activeElement), true);
  if (ime) {
    await click("Open attachments");
    await resize(false);
    await settle();
    assert.equal(await space(), ime);
    await click("Open attachments");
    assert.equal(await field.evaluate(el => el === document.activeElement), true);
    await resize(true);
    await settle();
    assert.equal(await space(), 0);
  }
  await resize(false);
  await field.fill("One\nTwo\nThree");
  await click("Insert emoji");
  await click("Send message");
  assert.equal(await field.inputValue(), "");
  assert.equal(await field.evaluate(el => el === window.originalComposer && el !== document.activeElement), true);
  assert.equal(await page.evaluate(() => window.__whisperCloseComposerPicker()), true);
  await settle();
  const touch = width === 390 ? await page.context().newCDPSession(page) : null;
  const pull = async (distance) => {
    const box = await slot.locator(".composer-grip").boundingBox();
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    const height = await space();
    if (touch) {
      await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
      for (let i = 1; i <= 4; i++) {
        await touch.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y + distance * i / 4 }] });
      }
      await page.evaluate(() => new Promise(requestAnimationFrame));
    } else {
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x, y + distance, { steps: 4 });
    }
    assert.ok(Math.abs(await space() - (height - distance)) < 2);
    if (touch) await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    else await page.mouse.up();
    await settle();
  };
  for (const toggle of ["Open attachments", "Insert emoji"]) {
    await click(toggle);
    await settle();
    const height = await space();
    await pull(12);
    assert.equal(await space(), height);
    await pull(80);
    assert.equal(await space(), 0);
  }
  await timeline.evaluate(el => { el.scrollTop -= 1800; });
  await settle();
  const before = await timeline.evaluate(el => el.scrollTop);
  await click("Open attachments");
  await settle();
  await snapshot("attach");
  assert.ok(Math.abs(before - await timeline.evaluate(el => el.scrollTop)) < 4);
  await click("Open attachments");
  await settle();
  assert.equal(await space(), 0);
  assert.equal(await field.evaluate(el => el === document.activeElement), false);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("composer-preview", { detail: { reply: "Hello" } })));
  await page.getByText("Replying to: Hello").waitFor();
  await field.fill("Reply");
  await click("Send message");
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("composer-preview", { detail: { edit: "Hello" } })));
  await page.getByText("Editing message").waitFor();
  await field.fill("Edited");
  await click("Save edit");
  await field.fill("Draft");
  for (const name of ["Gallery", "Camera"]) {
    await click("Open attachments");
    const [chooser] = await Promise.all([page.waitForEvent("filechooser"), click(name)]);
    await chooser.setFiles([]);
    await settle();
    assert.equal(await space(), 0);
    assert.equal(await field.inputValue(), "Draft");
  }
  if (width === 390) {
    await click("Open attachments");
    const [chooser] = await Promise.all([page.waitForEvent("filechooser"), click("Gallery")]);
    const png = await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      const context = canvas.getContext("2d");
      context.fillStyle = "#2365cc";
      context.fillRect(0, 0, canvas.width, canvas.height);
      return canvas.toDataURL().split(",")[1];
    });
    await chooser.setFiles({ name: "sample.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
    await click("Send selected media");
    await click("Open attachments");
    await page.waitForFunction(() => document.querySelector(".composer-slot canvas")?.getContext("2d").getImageData(50, 50, 1, 1).data[3] === 255);
    await click("Select recent photo sample.png");
    await click("Close media preview");
    assert.equal(await field.inputValue(), "Draft");
  }
  assert.deepEqual(errors, []);
  await page.close();
  console.log(`Composer checks passed at ${width} × ${height}`);
}

async function exerciseViewer(browser, origin) {
  const page = await browser.newPage({ viewport: { width: 390, height: 950 }, hasTouch: true });
  await page.route("**/api/messages/attachment/**", route => route.fulfill({ status: 503, body: "" }));
  await page.goto(origin + "fixture.html?layout", { waitUntil: "domcontentloaded", timeout: 120000 });
  const row = page.locator('[data-message-id="portrait"]');
  await row.scrollIntoViewIfNeeded();
  await page.locator('[data-message-id="landscape"]').getByLabel("Download image",{exact:true}).waitFor();
  const thumbnail = row.getByLabel("Open image preview");
  const node = await thumbnail.elementHandle();
  await thumbnail.click();
  const dialog = page.getByRole("dialog", { name: "Image preview" });
  const photo = dialog.locator("img");
  await photo.waitFor();
  assert.ok(await photo.evaluate(el => el.complete && el.naturalWidth > 0));
  await dialog.getByLabel("Zoom in").click();
  await dialog.getByText("150%").waitFor();
  await dialog.getByLabel("Reset zoom").click();
  const rect = await photo.boundingBox();
  const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
  const cdp = await page.context().newCDPSession(page);
  const pinch = (type,delta) => cdp.send("Input.dispatchTouchEvent", {type,touchPoints:delta ?
    [{x:x-delta,y,id:1},{x:x+delta,y,id:2}] : []});
  await pinch("touchStart",35);
  await pinch("touchMove",70);
  await pinch("touchEnd");
  await dialog.getByText("200%").waitFor({ timeout: 3000 });
  await dialog.getByLabel("Reset zoom").click();
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + 125, { steps: 8 });
  await page.mouse.up();
  await dialog.waitFor({ state: "detached" });
  assert.ok(await node.evaluate(el => el.isConnected));
  await page.close();
  console.log("Cached photo, uncached download control, zoom, drag dismissal and thumbnail identity passed.");
}

async function profileTimeline(browser, origin) {
  const page = await browser.newPage({ viewport: { width: 390, height: 800 } });
  await page.goto(origin + "fixture.html?profile", { waitUntil: "commit" });
  await page.locator('[data-message-id="m6099"]').waitFor({ timeout: 120000 });
  const result = await page.evaluate(async () => {
    const frames = [];
    const entries = [];
    const observer = new PerformanceObserver(list => entries.push(...list.getEntries()));
    observer.observe({ entryTypes: ["longtask", "layout-shift"] });
    let commits = 0, renderMs = 0, previous;
    const onRender = ({ detail }) => { commits++; renderMs += detail.duration; };
    await new Promise(requestAnimationFrame);
    window.addEventListener("timeline-profile", onRender);
    for (let frame = 0; frame < 90; frame++) {
      const now = await new Promise(requestAnimationFrame);
      if (previous !== undefined) frames.push(now - previous);
      previous = now;
      if (frame % 6 === 0) window.dispatchEvent(new CustomEvent("timeline-fixture", { detail: { burst: 6200 + frame } }));
    }
    window.removeEventListener("timeline-profile", onRender);
    entries.push(...observer.takeRecords());
    observer.disconnect();
    frames.sort((a, b) => a - b);
    return { commits, renderMs, frameP50Ms: frames[44], frameP95Ms: frames[84],
      framesOver25Ms: frames.filter(ms => ms > 25).length,
      longTasks: entries.filter(e => e.entryType === "longtask").length,
      layoutShift: entries.filter(e => e.entryType === "layout-shift" && !e.hadRecentInput).reduce((sum,e) => sum + e.value, 0) };
  });
  assert.ok(result.commits > 0);
  console.log(JSON.stringify(result));
  await page.close();
}

async function exerciseGestures(browser, origin) {
  const page = origin ? await browser.newPage({viewport:{width:390,height:810}, isMobile:true, hasTouch:true})
    : (await bundledFixture(browser)).page;
  if (!origin) await page.setViewportSize({width:390,height:810});
  const failures = [];
  page.on("pageerror", error => failures.push(error.message));
  await page.goto(origin ? origin + "fixture.html?gestures" : "https://whisper.invalid/?gestures", {waitUntil:"commit"});
  const bar = page.locator('[data-filter-id][aria-selected="true"]');
  await bar.waitFor({timeout:60000});
  const cdp = await page.context().newCDPSession(page);
  const touch = (type, x, y) => cdp.send("Input.dispatchTouchEvent", {
    type, touchPoints:x == null ? [] : [{x,y,id:1}],
  });
  const drag = async (x,y,dx,dy,stop="touchEnd") => {
    await touch("touchStart", x, y);
    for (let i=1;i<=5;i++) await touch("touchMove",x+dx*i/5,y+dy*i/5);
    if (stop) await touch(stop);
  };
  const active = id => page.locator('[data-filter-id="'+id+'"][aria-selected="true"]').waitFor({timeout:3000});
  const settle = () => page.waitForFunction(() => document.querySelectorAll(".home-filter-page").length === 1);
  const all = page.locator('[data-filter-page="all"]');
  await all.evaluate(node => { node.scrollTop=480; });
  const initial = await bar.boundingBox();
  await drag(310,470,-185,3,null);
  await page.evaluate(() => new Promise(requestAnimationFrame));
  const middle = await bar.boundingBox();
  assert.deepEqual(middle, initial, "selected filter stays stationary while dragging");
  assert.ok((await all.boundingBox()).x < -50, "conversation list follows the finger");
  assert.equal(await bar.evaluate(el => getComputedStyle(el).transitionProperty), "background-color, border-color, color");
  await touch("touchEnd");
  await active("unread");
  await drag(120,400,170,0,"touchCancel");
  await settle();
  await active("unread");
  await drag(4,340,190,5);
  await settle();
  await active("unread");
  await drag(220,500,12,-170);
  await active("unread");
  await page.locator('[data-filter-id="groups"]').click();
  await active("groups");
  await drag(300,450,-190,0);
  await settle();
  await active("groups");
  await page.evaluate(async () => {
    for (const id of ["unread","groups","all"]) {
      document.querySelector('[data-filter-id="'+id+'"]').click();
      await new Promise(requestAnimationFrame);
    }
  });
  await active("all");
  await settle();
  assert.equal(await all.evaluate(node => node.scrollTop),480);
  await page.getByText("disable").click();
  await drag(330,460,-210,0);
  await active("all");
  const bubble = page.locator("[data-bubble]");
  const rect = await bubble.boundingBox();
  await drag(100,rect.y+18,100,0,"touchCancel");
  await drag(100,rect.y+18,100,0);
  assert.equal(await bubble.innerText(),"reply 1");
  await page.getByText("sheet").click();
  const sheet = page.getByRole("dialog");
  const handle = sheet.locator(".touch-none");
  const grip = await handle.boundingBox();
  await drag(192,grip.y+8,0,25,"touchCancel");
  await handle.waitFor();
  await drag(192,(await handle.boundingBox()).y+8,0,74);
  await sheet.waitFor({state:"detached",timeout:3000});
  await page.getByText("home").click();
  await page.getByText("returned").waitFor();
  await page.waitForFunction(() => !document.documentElement.dataset.navigation);
  const click = name => page.getByRole("button",{name,exact:true}).click({timeout:5000});
  for (let pass=0;pass<2;pass++) {
    await click("appearance");
    await click(pass ? "Light" : "Dark");
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains("dark")), !pass);
    await click("close route");
    await click("profile");
    await page.getByLabel("Bio").waitFor({timeout:3000});
    await click("close route");
    await click("notifications");
    await page.getByRole("tab",{name:"Requests"}).click();
    await page.getByText("No requests yet.").waitFor({timeout:3000});
    await page.getByRole("tab",{name:"Activity"}).click();
    await click("close route");
  }
  const directory = page.getByRole("region",{name:"Chats and groups",exact:true});
  for (const [title,room] of [["Sam Lee","dm"],["Family","group"],["Alex","new"],["Tennis","joined"]]) {
    await click("search");
    await directory.waitFor({timeout:3000});
    assert.equal(await page.getByRole("textbox").inputValue(),"");
    assert.deepEqual(await directory.locator("button .font-semibold").allTextContents(),["Alex","Family","Sam Lee","Tennis"]);
    await directory.getByText(title,{exact:true}).click();
    await page.getByText("opened "+room,{exact:true}).waitFor({timeout:3000});
  }
  for (const [query,room] of [["Sam Lee","dm"],["@sunrise","dm"],["Family","group"]]) {
    await click("search");
    await page.getByRole("textbox").fill(query);
    const result = page.getByRole("region",{name:"Chats"}).getByRole("button");
    await result.first().waitFor({timeout:3000});
    assert.equal(await result.count(),1);
    await result.click();
    await page.getByText("opened "+room,{exact:true}).waitFor({timeout:3000});
  }
  await click("search");
  await page.getByRole("region",{name:"Recent searches"}).getByText("Family").waitFor({timeout:3000});
  assert.equal(await page.getByText("Family",{exact:true}).count(),1);
  await click("Clear history");
  await directory.getByText("Family").waitFor({timeout:3000});
  await page.getByRole("textbox").fill("Sam");
  await click("Clear search");
  assert.equal(await directory.getByRole("button").count(),4);
  await click("Back to chats");
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.locator('[data-filter-id="groups"]').click();
  await active("groups");
  assert.equal(await page.locator(".home-filter-page").count(),1);
  assert.deepEqual(failures,[]);
  await page.close();
  console.log("Touch tracking, cancellation, edges, interruption, scroll restoration, reply, sheet, navigation, cleared chat search and reduced motion passed.");
}

async function exerciseHistory(browser, origin) {
  const page = origin ? await browser.newPage({viewport:{width:390,height:800}})
    : (await bundledFixture(browser)).page;
  if (!origin) await page.setViewportSize({width:390,height:800});
  await page.addInitScript(() => {
    const original = Element.prototype.animate;
    window.arrivals = [];
    Element.prototype.animate = function(frames, options) {
      if (this.matches("[data-message-bubble]") && frames?.[0]?.translate)
        window.arrivals.push(this.closest("[data-message-id]").dataset.messageId);
      return original.call(this,frames,options);
    };
  });
  await page.goto(origin ? origin+"fixture.html" : "https://whisper.invalid/",{waitUntil:"commit"});
  const row = id => page.locator('[data-message-id="m'+id+'"]');
  const update = detail => page.evaluate(value => window.dispatchEvent(new CustomEvent("timeline-fixture",{detail:value})),detail);
  await row(6099).waitFor({timeout:60000});
  await update("append");
  await row(6100).waitFor();
  await update("live");
  await row(6101).waitFor();
  await update("receipt");
  const timeline = page.locator(".message-timeline");
  await timeline.evaluate(node => { node.scrollTop = 0; });
  await row(100).waitFor({timeout:4000});
  await page.getByText("Load older messages").click();
  await page.getByText("Load older messages").waitFor({state:"detached"});
  await timeline.evaluate(node => { node.scrollTop = 0; });
  await row(1).waitFor({timeout:4000});
  await timeline.evaluate(node => { node.scrollTop = node.scrollHeight; });
  await row(6101).waitFor({timeout:4000});
  await page.evaluate(() => {
    Object.defineProperty(document,"hidden",{value:true,configurable:true});
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await update({burst:6205});
  await row(6205).waitFor({timeout:4000});
  await page.evaluate(() => {
    delete document.hidden;
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await update({burst:6206});
  await row(6206).waitFor({timeout:4000});
  assert.deepEqual(await page.evaluate(() => window.arrivals),["m6101","m6206"]);
  await update({burst:6207});
  const ticks = row(6207).locator(".message-ticks").last();
  await ticks.waitFor({state:"attached"});
  const widths = [];
  for (const tick of ["Sending","Sent","Delivered","Read"]) {
    await update({tick});
    await row(6207).locator('.message-ticks[aria-label="'+tick+'"]').last().waitFor({state:"attached"});
    widths.push(await ticks.evaluate(element=>element.offsetWidth));
  }
  assert.ok(widths[0] > 0 && widths.every(width=>width===widths[0]));
  assert.deepEqual(await page.evaluate(() => window.arrivals),["m6101","m6206","m6207"]);
  await page.emulateMedia({reducedMotion:"reduce"});
  await update({burst:6208});
  await row(6208).waitFor({timeout:4000});
  assert.deepEqual(await page.evaluate(() => window.arrivals),["m6101","m6206","m6207"]);
  await page.close();
  console.log("No replay on history, pagination, receipts, virtual remount or simulated background. Live arrivals resumed.");
}

async function bundledFixture(browser) {
  const fs = require("node:fs");
  const {outputFiles} = await require("esbuild").build({
    entryPoints:["tests/timeline.browser.jsx"], bundle:true, write:false, jsx:"automatic",
    format:"esm", loader:{".css":"empty",".svg":"dataurl",".png":"dataurl",".webp":"dataurl"},
    define:{"process.env.NODE_ENV":'"production"',"import.meta.env":"{}","import.meta.glob":"emptyPickerAssets"},
    banner:{js:"const emptyPickerAssets = () => ({'../assets/reactions/hello.gif':'/hello.gif'});"},
  });
  const css = fs.readdirSync("dist/assets").filter(name=>name.endsWith(".css")).sort().reverse()
    .map(name=>fs.readFileSync("dist/assets/"+name,"utf8")).join("\n");
  const page = await browser.newPage({viewport:{width:360,height:720},isMobile:true,hasTouch:true});
  const errors = [];
  page.on("pageerror",error=>errors.push(error.message));
  await page.route("**/*", route=>{
    const url = new URL(route.request().url());
    if (url.hostname !== "whisper.invalid") return route.abort();
    if (url.pathname === "/hello.gif") return route.fulfill({contentType:"image/gif",body:fs.readFileSync("src/assets/reactions/hello.gif")});
    if (url.pathname === "/fixture.js") return route.fulfill({contentType:"text/javascript",body:outputFiles[0].text});
    if (url.pathname === "/") return route.fulfill({contentType:"text/html",
      body:'<meta name="viewport" content="width=device-width, initial-scale=1"><style>'+css+'</style><div id="root"></div><script type="module" src="/fixture.js"></script>'});
    return route.abort();
  });
  return {page,errors};
}

async function exerciseSizing(browser) {
  const {page,errors} = await bundledFixture(browser);
  await page.emulateMedia({ reducedMotion: "reduce" });
  const issues = [];
  let cases = 0;
  for (const short of [320,360,412,480,600,768]) {
    const long = Math.round(short * 1.75);
    for (const [width,height] of [[short,long],[long,short]]) {
      await page.setViewportSize({width,height});
      await page.goto("https://whisper.invalid/?layout");
      await page.locator(".message-timeline").waitFor();
      for (const scale of [1,1.3,2]) {
        const result = await page.evaluate(async scale => {
          const root = document.documentElement;
          root.style.fontSize = 16 * scale + "px";
          root.style.setProperty("--safe-left", innerWidth > innerHeight ? "32px" : "0px");
          root.style.setProperty("--safe-bottom", scale === 1 ? "24px" : "48px");
          root.classList.toggle("dark", scale === 1.3);
          const list = document.querySelector(".message-timeline");
          const settle = async () => {
            for (let i=0;i<5;i++) await new Promise(resolve=>requestAnimationFrame(resolve));
          };
          const problems = new Set();
          await settle();
          for (const pos of [1,.5,0]) {
            list.scrollTop = pos * (list.scrollHeight-list.clientHeight);
            await settle();
            if (root.scrollWidth > innerWidth || list.scrollWidth > list.clientWidth+1) problems.add("horizontal overflow");
            for (const node of list.querySelectorAll("[data-message-bubble]")) {
              const r = node.getBoundingClientRect();
              if (r.left < -1 || r.right > innerWidth+1) problems.add("bubble clipped");
            }
          }
          const bubble = list.querySelector("[data-message-bubble]");
          const text = getComputedStyle(bubble.querySelector(".message-body > .whitespace-pre-wrap"));
          if (Math.abs(parseFloat(text.fontSize)-16*scale)>.1 ||
              Math.abs(parseFloat(text.lineHeight)-21*scale)>.1) problems.add("message typography");
          bubble.dispatchEvent(new MouseEvent("contextmenu",{bubbles:true,cancelable:true}));
          await settle();
          const bar = document.querySelector('[data-reaction-picker="true"]');
          const buttons = [...(bar?.querySelectorAll("button") || [])].map(b=>b.getBoundingClientRect());
          const targetWidth = Math.min(48,(innerWidth-24)/7);
          if (buttons.length !== 7 || buttons.some(r=>Math.abs(r.y-buttons[0].y)>1 || r.height<47.9 || r.width<targetWidth-.1 || r.left<0 || r.right>innerWidth+1) || bar.scrollWidth>bar.clientWidth+1)
            problems.add("reaction row "+JSON.stringify(buttons.map(r=>[r.x,r.y,r.width,r.height].map(Math.round))));
          const row = bubble.closest(".message-row--selected");
          if (!row || list.scrollWidth > list.clientWidth+1) problems.add("selection layout");
          else {
            const band = getComputedStyle(row,"::before");
            if (band.top !== "-3px" || band.bottom !== "-3px" || band.borderRadius !== "0px" ||
                band.pointerEvents !== "none" || band.boxShadow === "none") problems.add("selection band");
          }
          bar?.querySelector('button[aria-label^="React "]')?.click();
          await settle();
          if (document.querySelector(".message-row--selected, [data-reaction-picker]") ||
              window.__whisperCloseMessageSelection) problems.add("reaction left selection active");
          return [...problems];
        },scale);
        if (result.length) issues.push({width,height,scale,result});
        cases++;
      }
    }
  }
  await page.close();
  assert.deepEqual(errors,[]);
  console.log("Responsive sizing",cases,"cases,",issues.length,"failures",JSON.stringify(issues.slice(0,2)));
  assert.equal(issues.length,0);
}

async function exerciseRecording(browser) {
  const {page, errors} = await bundledFixture(browser);
  page.setDefaultTimeout(7000);
  await page.addInitScript(() => {
    window.stops = 0;
    Object.defineProperty(navigator, "mediaDevices", {value:{
      getUserMedia:async()=>({getTracks:()=>[{stop:()=>window.stops++}]})
    }});
    window.MediaRecorder = class {
      static isTypeSupported() { return true; }
      start() { this.state = "recording"; }
      stop() {
        this.state = "inactive";
        this.ondataavailable({data:new Blob(["synthetic voice"])});
        queueMicrotask(()=>this.onstop());
      }
    };
  });
  await page.goto("https://whisper.invalid/?composer");
  const mic = page.getByLabel("Hold to record a voice message");
  const gesture = async(dx,dy) => {
    const {x,y,width,height} = await mic.boundingBox();
    await page.mouse.move(x+width/2,y+height/2);
    await page.mouse.down();
    await page.getByText(/Slide to cancel/).waitFor();
    await page.mouse.move(x+width/2+dx,y+height/2+dy,{steps:5});
    await page.mouse.up();
  };
  await gesture(-110,0);
  await page.waitForFunction(()=>window.stops===1);
  await gesture(0,-95);
  await page.getByLabel("Discard voice recording").click();
  assert.deepEqual(await page.evaluate(()=>[window.stops,!!window.lastPickerFile]),[2,false]);
  await gesture(0,-95);
  await page.evaluate(() => {
    Object.defineProperty(document,"hidden",{value:true,configurable:true});
    document.dispatchEvent(new Event("visibilitychange"));
    delete document.hidden;
    document.dispatchEvent(new Event("visibilitychange"));
  });
  assert.deepEqual(await page.evaluate(()=>[window.stops,!!window.lastPickerFile]),[3,false]);
  await gesture(0,-95);
  await page.evaluate(() => {
    const now = Date.now;
    window.restoreClock = () => { Date.now = now; };
    Date.now = () => now() + 121000;
  });
  await page.waitForFunction(()=>window.stops===4);
  await page.evaluate(()=>window.restoreClock());
  await page.getByText("2:00",{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>!!window.lastPickerFile),false);
  await page.getByLabel("Discard voice recording").click();
  await gesture(0,-95);
  await page.getByText("0:01",{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>!!window.lastPickerFile),false);
  await page.getByLabel("Send voice recording").click();
  await page.waitForFunction(()=>window.lastPickerFile?.kind==="voice");
  assert.equal(await page.evaluate(()=>window.stops),5);
  assert.deepEqual(errors,[]);
  await page.close();
  console.log("PASS synthetic voice cancel, lock, discard, background, time limit and explicit send");
}

async function exerciseOpening(browser) {
  const {page,errors} = await bundledFixture(browser);
  page.setDefaultTimeout(6000);
  await page.goto("https://whisper.invalid/?opening");
  for (const name of ["Direct","Group","Direct"]) {
    const frames = await page.getByRole("button",{name,exact:true}).evaluate(async button=>{
      const start = performance.now();
      button.click();
      const samples = [];
      do {
        await new Promise(requestAnimationFrame);
        const el = document.querySelector(".message-timeline");
        if (!el) continue;
        const last = el.querySelector('[data-message-id="m40"]');
        samples.push([Math.round(performance.now()-start),el.scrollHeight-el.clientHeight-el.scrollTop,
          last ? Math.round(last.getBoundingClientRect().bottom) : null,
          document.querySelector(".motion-latest")?.dataset.visible]);
      } while (performance.now()-start < 400 || samples.length < 5 && performance.now()-start < 1200);
      return samples;
    });
    console.log(name,JSON.stringify(frames.slice(0,8)));
    assert.ok(frames.length);
    assert.ok(frames.every(([,gap,y,visible])=>Math.abs(gap)<=1 && y && Math.abs(y-frames[0][2])<=1 && visible!=="true"));
    await page.getByRole("button",{name:"Search messages",exact:true}).click();
    const search = page.getByLabel("Search loaded messages");
    await search.fill("Message 40");
    assert.equal(await search.evaluate(node=>document.activeElement===node),true);
    await page.evaluate(()=>window.__whisperClosePrivateMenu());
    await search.waitFor({state:"detached"});
    await page.getByRole("button",{name:"Back to chats"}).click();
    await page.getByText("Group",{exact:true}).waitFor();
    await page.evaluate(()=>Promise.allSettled(document.getAnimations().filter(a=>a.effect?.getTiming().iterations===1).map(a=>a.finished)));
  }
  for (const [name,status] of [["Pending group",/Securing the group/],["Pending direct",/Securing this chat/]]) {
    await page.getByRole("button",{name}).click();
    await page.getByText(status).waitFor();
    const field=page.getByLabel("Message",{exact:true});
    await field.fill("Draft while connecting");
    const send=page.getByRole("button",{name:"Send message",exact:true});
    assert.ok(await send.isDisabled());
    assert.equal(await page.getByText(/Check again|Verify devices|Messages and media are end-to-end/).count(),0);
    await page.evaluate(()=>window.finishSetup());
    await page.locator(".message-timeline").waitFor();
    assert.equal(await field.inputValue(),"Draft while connecting");
    assert.ok(await send.isEnabled());
    await page.getByRole("button",{name:"Back to chats"}).click();
    await page.getByText("Group",{exact:true}).waitFor();
  }
  assert.deepEqual(errors,[]);
  await page.close();
  console.log("PASS direct and group drafting across setup, no code prompt or early send");
  console.log("PASS direct and group opening stays anchored from the first timeline frame");
}

async function exercisePhotos(browser) {
  const {page,errors} = await bundledFixture(browser);
  page.setDefaultTimeout(10000);
  const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aNe0AAAAASUVORK5CYII=";
  let originals = 0;
  await page.route("**/_capacitor_content_/media/external/images/media/42",route=>{
    originals++;
    return route.fulfill({contentType:"image/png",body:Buffer.from(png,"base64")});
  });
  await page.addInitScript(mockAndroid,{photoData:png});
  await page.goto("https://whisper.invalid/?composer");
  const button = name=>page.getByRole("button",{name,exact:true});
  await button("Open attachments").click();
  await button("Show recent photos").click();
  await page.getByText(/Photo access is off/).waitFor();
  assert.ok(await button("Gallery").isEnabled());
  assert.equal(await page.getByText("Browse photos").count(),0);
  await page.evaluate(()=>{ window.access="selected"; });
  await button("Show recent photos").click();
  await button("Choose more photos").waitFor();
  const photo = button("Select recent photo 0.png");
  await photo.locator("img").waitFor();
  assert.equal(originals,0);
  const first = await photo.boundingBox();
  const fifth = await button("Select recent photo 4.png").boundingBox();
  assert.equal(first.x,fifth.x);
  assert.ok(fifth.y>first.y);
  await photo.click();
  await button("Send selected media").waitFor();
  assert.equal(originals,1);
  assert.equal(await page.evaluate(()=>window.lastPickerFile),undefined);
  await button("Close media preview").click();
  await button("Open attachments").click();
  await photo.locator("img").waitFor();
  await button("Gallery").click();
  await button("Collapse attachments").waitFor();
  await page.waitForFunction(()=>Number(getComputedStyle(document.querySelector(".composer-slot"),"::before").opacity)>.25);
  await button("Recents").click();
  await button("Recents 127 items").waitFor();
  assert.equal(await button("Recents 127 items").getAttribute("aria-pressed"),"true");
  await page.evaluate(()=>window.__whisperCloseComposerPicker());
  await button("Camera 125 items").waitFor({state:"detached"});
  await button("Recents").click();
  await button("Camera 125 items").click();
  await button("Camera").waitFor();
  await button("Select recent photo 1.png").waitFor();
  assert.equal(await photo.count(),0);
  const grid = page.locator('[aria-label="Device media"]');
  for (const cursor of ["48","96"]) {
    await grid.evaluate(node=>{node.scrollTop=node.scrollHeight;});
    await page.waitForFunction(value=>window.pages.some(([id,c])=>id==="-23"&&c===value),cursor);
  }
  await grid.evaluate(node=>{node.scrollTop=node.scrollHeight;});
  await button("Select recent photo 125.png").locator("img").waitFor();
  const last = await button("Select recent photo 125.png").boundingBox();
  assert.ok(last.y + last.height <= (await button("Browse device files").boundingBox()).y);
  assert.ok(await grid.locator("button").count()<60);
  assert.deepEqual(await page.evaluate(()=>window.pages.filter(([id])=>id==="-23").map(([,c])=>c)),["","48","96"]);
  await button("Camera").click();
  await button("Videos 1 item").click();
  await grid.getByText("1:16").waitFor();
  await button("Select recent video clip.mp4").click();
  await page.getByText("Choose a file under 3 MB.").waitFor();
  assert.equal(originals,1);
  await button("Keep original JPEG quality").click();
  assert.equal(await button("Keep original JPEG quality").getAttribute("aria-pressed"),"true");
  await button("Close gallery").click();
  await button("Open attachments").click();
  await photo.locator("img").waitFor();
  await photo.evaluate(node=>{
    const touch = (type, y) => {
      const event = new Event(type, { bubbles:true });
      event.touches = event.changedTouches = [{clientY:y}];
      node.dispatchEvent(event);
    };
    touch("touchstart", 320);
    touch("touchend", 190);
  });
  await button("Recents").waitFor();
  await button("Recents").click();
  await button("Camera 125 items").waitFor();
  await page.evaluate(()=>{
    window.access="none";
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await button("Show recent photos").waitFor();
  assert.equal(await photo.count(),0);
  assert.equal(await button("Camera 125 items").count(),0);
  assert.deepEqual(errors,[]);
  await page.close();
  console.log("PASS simulated Android photo access denial, limited gallery, album switching, paging to the last item, video duration, HD, Back, dimming, four columns, one original, preview, cancel and revoked permission");
}

async function exerciseNotice(browser) {
  const {page,errors} = await bundledFixture(browser);
  await page.goto("https://whisper.invalid/?notice");
  const notice = page.getByRole("button",{name:/Messages and media are end-to-end encrypted/});
  const update = state => page.evaluate(value=>window.showTimeline(value),state);
  await notice.waitFor({timeout:12000}).catch(async error=>{
    throw new Error(errors.join("\n") || await page.locator("body").innerText(),{cause:error});
  });
  assert.equal(await page.getByText("Today",{exact:true}).count(),1);
  assert.equal(await page.getByText("No messages yet").count(),0);
  await notice.click();
  await page.getByText("End-to-end encryption is active").waitFor();
  await page.getByRole("button",{name:"Back",exact:true}).click();
  await page.evaluate(()=>document.documentElement.classList.add("dark"));
  await update({count:3});
  const first = page.locator('[data-message-id="m1"]');
  await first.waitFor();
  const card = await notice.boundingBox();
  assert.ok(card.y+card.height <= (await first.boundingBox()).y);
  await update({count:3,search:"nonexistent"});
  await page.getByText("No matching messages").waitFor();
  assert.equal(await notice.count(),0);
  await update({count:6000});
  await page.locator('[data-message-id="m6000"]').waitFor();
  await page.locator(".message-timeline").evaluate(node=>{node.scrollTop=0;});
  await first.waitFor();
  assert.equal(await notice.count(),1);
  await update({count:0});
  await first.waitFor({state:"detached"});
  await notice.waitFor();
  await update({count:1});
  await first.waitFor();
  assert.equal(await notice.count(),1);
  await update({count:1,legacy:true});
  await page.getByText(/These older messages/).waitFor();
  assert.equal(await notice.count(),0);
  assert.deepEqual(errors,[]);
  await page.close();
  console.log("PASS empty, existing, virtualized, cleared and restarted chat notice, search, verification link and legacy warning");
}

async function run() {
  if (process.argv.includes("--sizing") || process.argv.includes("--bundled-gestures") || process.argv.includes("--opening") || process.argv.includes("--notice") || process.argv.includes("--photos") || process.argv.includes("--bundled-overlay") || process.argv.includes("--recording")) {
    const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
    try {
      if (process.argv.includes("--bundled-overlay")) for (const navigation of [24,48]) await exerciseOverlay(browser,null,navigation);
      if (process.argv.includes("--bundled-gestures")) {
        await exerciseGestures(browser);
        await exerciseHistory(browser);
      }
      if (process.argv.includes("--opening")) await exerciseOpening(browser);
      if (process.argv.includes("--sizing")) await exerciseSizing(browser);
      if (process.argv.includes("--recording")) await exerciseRecording(browser);
      if (process.argv.includes("--notice")) await exerciseNotice(browser);
      if (process.argv.includes("--photos")) await exercisePhotos(browser);
    }
    finally { await browser.close(); }
    return;
  }
  const server = await createServer({
    optimizeDeps: { entries: ["tests/timeline.browser.jsx"], holdUntilCrawlEnd: false },
    cacheDir: "node_modules/.cache/whisper-composer-vite",
    server: { host: "127.0.0.1", port: 0, hmr: false, watch: null },
    plugins: [{
      name: "composer-test",
      configureServer(vite) {
        vite.middlewares.use(async (req, res, next) => {
          if (!req.url.startsWith("/fixture.html")) return next();
          res.setHeader("content-type", "text/html");
          res.end(await vite.transformIndexHtml(req.url, '<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/tests/timeline.browser.jsx"></script></body></html>'));
        });
      },
    }],
  });
  let browser;
  try {
    await server.listen();
    browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
    if (process.argv.includes("--gestures")) {
      await exerciseGestures(browser, server.resolvedUrls.local[0]);
      await exerciseHistory(browser, server.resolvedUrls.local[0]);
      return;
    }
    if (process.argv.includes("--profile-timeline")) {
      await profileTimeline(browser, server.resolvedUrls.local[0]);
      return;
    }
    const url = server.resolvedUrls.local[0] + "fixture.html?composer";
    if (process.argv.includes("--viewer")) {
      await exerciseViewer(browser, server.resolvedUrls.local[0]);
      return;
    }
    for (const navigation of [24, 48]) await exerciseOverlay(browser, url, navigation);
    if (process.argv.includes("--overlay")) return;
    for (const config of [[390, 810, 345, true, false], [320, 620, 230, false, true],
      [800, 360, 0, true, false], [1280, 780, 0, false, false]]) {
      await exercise(browser, url, ...config);
    }
  } finally {
    await browser?.close();
    await server.close();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
