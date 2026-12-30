import assert from "node:assert/strict";
import {setTimeout as delay} from "node:timers/promises";

export async function checkDurability({a,b,accounts,server,origin,marker,send,button,exact,input,enter,ready,checkStore,android,device,pages}) {
  const online = android ? a : b;
  let returning = android ? b : a;
  const count = 85;
  const seeLatest = async (page,text) => {
    for (let i=0; i<200; i++) {
      if (await exact(page,text).isVisible()) return;
      const jump = page.getByRole("button",{name:"Jump to latest message"});
      if (await jump.isVisible()) await jump.click({timeout:1200}).catch(() => {});
      await delay(150);
    }
    throw new Error("Latest message missing");
  };
  const start = marker+" start";
  const queued = marker+" pending on restart";
  await send(online,start);
  await exact(returning,start).waitFor();
  const context = returning.context();
  if (android) {
    assert.equal(device.serial(),"emulator-5586");
    await device.shell("am force-stop com.whisper.chat");
  } else {
    await returning.evaluate(() => navigator.serviceWorker.ready.then(() => true));
    await context.setOffline(true);
    await send(returning,queued);
    await exact(returning,queued).waitFor();
    await checkStore(returning,1);
    await returning.close();
  }
  const missed = n => marker+" missed "+n;
  for (let i=1;i<=count;i++) await send(online,missed(i));
  for (let i=0;await server.events.countDocuments() !== count+1;i++) {
    assert.ok(i < 300,"Live messages did not commit");
    await delay(100);
  }
  if (android) {
    await device.shell("am start -W -n com.whisper.chat/.MainActivity");
    returning = await (await device.webView({pkg:"com.whisper.chat"},{timeout:45000})).page();
  } else {
    const expired = await context.newPage();
    await expired.clock.setFixedTime(new Date(Date.now()+25*3600000));
    await expired.goto(origin);
    await expired.getByRole("button",{name:"Account menu"}).waitFor();
    assert.equal(await expired.locator("[data-room]").filter({hasText:"MLS staging"}).count(),0);
    assert.equal(await expired.locator("[data-mls-verified]").count(),0);
    await expired.clock.setFixedTime(new Date());
    await expired.close();
    console.log("PASS simulated 25-hour offline cold open with expired directory");
    returning = await context.newPage();
    await returning.goto(origin);
  }
  pages[android ? 1 : 0] = returning;
  await enter(returning);
  await ready(returning);
  if (!android) {
    await exact(returning,queued).waitFor();
    server.dropNextAck();
    await context.setOffline(false);
    await seeLatest(online,queued);
  }
  await seeLatest(returning,missed(count));
  const end = marker+" caught up";
  await send(online,end);
  await seeLatest(returning,end);
  await seeLatest(online,end);
  for (let attempt=0;;attempt++) {
    try { await checkStore(returning,0); break; }
    catch (error) { if (attempt >= 150) throw error; await delay(100); }
  }
  const docs = await server.events.find({room:server.room}).sort({seq:1}).toArray();
  assert.equal(docs.length,count+(android ? 2 : 3));
  assert.equal(new Set(docs.map(item => item.id)).size,docs.length);
  assert.ok(docs.every((item,i) => item.seq === i+1));
  const ids = page => page.locator("[data-message-id]").evaluateAll(elements =>
    elements.map(el => el.getAttribute("data-message-id")).slice(-4));
  for (const page of [online,returning]) assert.deepEqual(await ids(page),docs.slice(-4).map(item => item.id));
  console.log("PASS multi-page offline catch-up, ordered tail and unique server sequences");
  if (android) {
    console.log("PASS Android force-stop and manual relaunch");
    return;
  }
  await button(returning,"Back to chats");
  await button(returning,"Account menu");
  const signout = returning.waitForResponse(r => r.url().endsWith("/api/users/logout"));
  await exact(returning,"Logout").click();
  const response = await signout;
  assert.equal(response.status(),200);
  const headers = {Authorization:response.request().headers().authorization};
  assert.equal((await fetch(origin+"/probe/directory",{headers})).status,401);
  await returning.locator("#username").fill(accounts[1].email);
  await returning.locator("#password").fill(accounts[1].secret);
  await button(returning,"Sign in");
  await enter(returning);
  await returning.getByLabel("Your device code").waitFor();
  assert.equal(await input(returning).count(),0);
  assert.ok(!await returning.evaluate(marker => document.body.innerText.includes(marker),marker));
  console.log("PASS UI logout, rejected prior session and unapproved account switch on the same profile");
}
