import assert from "node:assert/strict";
import { packs } from "../../src/lib/stickerPacks.js";

export async function checkStickers({a,b,c,server,marker,send,ready,button,checkStore}) {
  const room = page => page.locator("[data-room]").filter({hasText:"Sticker"}).first();
  const sticker = (page, name) => page.locator("[data-message-bubble]").getByRole("img",{name:name + " sticker",exact:true});
  const open = async page => {
    await button(page,"Insert emoji");
    await button(page,"Stickers");
  };
  const select = async action => {
    await sticker(b,"Mochi Love").first().click({button:"right"});
    await b.locator("header").getByRole("button",{name:action,exact:true}).first().click();
  };
  const gifRequests = [];
  a.on("request",request => {
    if (new URL(request.url()).hostname.endsWith(".giphy.com")) gifRequests.push("request");
  });
  await a.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  const cached = await a.evaluate(async () => {
    const shell = await caches.open((await caches.keys()).find(key=>key.startsWith("whisper-shell-")));
    return (await shell.keys()).filter(request=>request.url.includes("/stickers/")).length;
  });
  assert.equal(cached,packs.reduce((sum,pack)=>sum+pack.items.length,0));
  await open(a);
  await button(a,"Recent stickers");
  await a.getByText("Stickers you send will appear here.").waitFor();
  for (const name of ["Happy Birthday","Anniversary","Important Days","Festivals","Animals","Trending"]) {
    await button(a,name+" pack");
    await a.getByRole("heading",{name,exact:true}).waitFor();
    assert.equal(await a.getByRole("button",{name:/Send .* sticker/}).count(),10);
  }
  await button(a,"Festivals pack");
  await button(a,"Send Happy Diwali sticker");
  await sticker(b,"Happy Diwali").waitFor();
  assert.equal(await sticker(b,"Happy Diwali").evaluate(async img=>{await img.decode();return img.naturalWidth;}),320);
  await button(a,"Sprout pack");
  await a.getByRole("button",{name:"Send Sprout Cool sticker"}).waitFor();
  assert.equal(await a.getByRole("button",{name:/Send Mochi/}).count(),0);
  await button(a,"All stickers");
  if (process.env.PICKER_SCREENSHOT) {
    await a.locator(".composer-panel:visible").screenshot({path:".whisper-test/picker-overview.png", animations:"disabled"});
  }
  await button(a,"❤️ Love");
  assert.equal(await a.getByRole("button",{name:/Send .* sticker/}).count() >= 2,true);
  await button(a,"❤️ Love");
  const field = a.getByRole("textbox",{name:"Search stickers"});
  assert.equal(await field.count(),0);
  await button(a,"Search stickers");
  await field.waitFor();
  const bounds = await a.locator(".composer-panel:visible").boundingBox();
  assert.ok(bounds.y <= 1 && bounds.height >= 839,JSON.stringify(bounds));
  await field.fill("no-such-sticker");
  await a.getByText("No stickers found.").waitFor();
  await field.fill("🐱 ❤️");
  if (process.env.PICKER_SCREENSHOT) {
    await a.locator(".composer-panel:visible").screenshot({path:".whisper-test/picker-results.png", animations:"disabled"});
  }
  assert.equal(await a.getByRole("button",{name:/Send .* sticker/}).count(),1);
  await button(a,"Send Mochi Love sticker");
  await sticker(b,"Mochi Love").first().waitFor();
  if (c) await sticker(c,"Mochi Love").first().waitFor();
  assert.equal(await sticker(b,"Mochi Love").first().evaluate(async img => { await img.decode(); return img.naturalWidth; }),320);
  assert.equal(await field.count(),0);
  assert.ok(await sticker(b,"Mochi Love").first().evaluate(el=>getComputedStyle(el.closest("[data-message-bubble]")).backgroundColor === "rgba(0, 0, 0, 0)"));
  await a.getByRole("region",{name:"Recent stickers"}).getByRole("button",{name:"Send Mochi Love sticker"}).waitFor();
  assert.equal(gifRequests.length,0);
  await select("Reply");
  await b.getByText("Replying to: Sticker",{exact:true}).waitFor();
  await send(b,marker+" reply");
  await a.getByLabel("Jump to quoted message: Sticker",{exact:true}).waitFor();
  await select("Forward message");
  await b.getByText("Forward Sticker to this verified chat?").waitFor();
  await button(b,"Forward");
  await sticker(a,"Mochi Love").nth(1).waitFor();
  await sticker(b,"Mochi Love").first().dispatchEvent("error");
  await b.getByText("Sticker unavailable").waitFor();
  assert.equal(await b.getByText("mochi.love").count(),0);
  console.log("PASS local search, category, emoji, pack, Recents, WebP decode, encrypted delivery, reply, forwarding and image-error fallback");
  await a.context().setOffline(true);
  await button(a,"Sprout pack");
  await button(a,"Send Sprout Cool sticker");
  await sticker(a,"Sprout Cool").waitFor();
  await a.locator('button[aria-label="Send Sprout Cool sticker"][aria-busy="false"]').first().waitFor();
  await checkStore(a,1);
  assert.equal(await sticker(b,"Sprout Cool").count(),0);
  await a.reload();
  await a.locator("[data-room]").filter({hasText:/MLS staging|Sticker/}).first().click();
  await ready(a);
  await sticker(a,"Sprout Cool").waitFor();
  await sticker(a,"Sprout Cool").evaluate(img => img.decode());
  await checkStore(a,1);
  await a.context().setOffline(false);
  await sticker(b,"Sprout Cool").waitFor();
  if (c) await sticker(c,"Sprout Cool").waitFor();
  await sticker(a,"Sprout Cool").locator("xpath=ancestor::*[@data-message-bubble][1]").press("Space");
  await button(a,"Edit caption");
  const caption = a.getByPlaceholder("Add a caption");
  assert.equal(await caption.inputValue(),"");
  await caption.fill(marker + " caption");
  await button(a,"Save edit");
  await b.getByText(marker + " caption",{exact:true}).waitFor();
  await sticker(b,"Sprout Cool").waitFor();
  console.log("PASS encrypted sticker caption after offline restart");
  await open(a);
  await button(a,"Emoji pack");
  await button(a,"Send 😀 sticker");
  await sticker(b,"😀").waitFor();
  assert.equal(await sticker(b,"Sprout Cool").count(),1);
  assert.equal(await server.media.countDocuments(),0);
  await button(b,"Back to chats");
  await room(b).waitFor();
  console.log("PASS offline restart, sealed queue, reconnect, emoji sticker, no media upload and chat preview");
}
