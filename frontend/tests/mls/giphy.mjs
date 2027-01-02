import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

export async function checkGiphy(a, b, marker, owner, peer) {
  // Simulate upgrades from both old per-account settings before mounting the picker.
  for (const [page,id,mode] of [[a,owner,"off"],[b,peer,"manual"]]) {
    await page.evaluate(([id,mode])=>localStorage.setItem("whisper:giphy:"+id,mode),[id,mode]);
  }
  const media = "https://media2.giphy.com/media/v1.abc_DEF/Gif123/giphy.gif?cid=abc&rid=giphy.gif&ct=g&test=" + marker;
  const thumbnail = "https://media1.giphy.com/media/Gif123/200w.gif?rid=thumb&ct=g";
  const image = await readFile("src/assets/reactions/hello.gif");
  const calls = [], loads = [];
  for (const page of [a, b]) {
    await page.route(/^https:\/\/[^/]+\.giphy\.com\//, async route => {
      const url = route.request().url();
      const headers = { "access-control-allow-origin": "*" };
      if (url === media || url === thumbnail) {
        loads.push([page === a ? "a" : "b", url]);
        return route.fulfill({ headers, contentType: "image/gif", body: image });
      }
      const target = new URL(url);
      const q = target.searchParams.get("q");
      const offset = Number(target.searchParams.get("offset"));
      calls.push({ path: target.pathname, q, offset, key: target.searchParams.get("api_key") });
      if (q === "limited") return route.fulfill({ headers, status: 429 });
      const data = q === "missing" ? [] : [{
        title: offset ? "Second" : "Hello", username: "artist", images: {
          fixed_width_small: { url: thumbnail, width: "240", height: "200" }, original: { url: media },
        },
      }];
      return route.fulfill({ headers, json: { data, pagination: { total_count: 2 } } });
    });
  }
  const click = (page, name) => page.getByRole("button", { name, exact: true }).first().click();
  await click(a, "Insert emoji");
  await click(a, "GIF");
  assert.equal(await a.getByText("Allow GIPHY", {exact:true}).count(),0);
  await a.getByText("Load more", {exact:true}).waitFor();
  const credit = a.getByText("@artist",{exact:true});
  await credit.waitFor();
  assert.equal(await credit.evaluate(el=>getComputedStyle(el.parentElement).opacity),"0");
  const tile = a.getByRole("button",{name:"Send GIF Hello"});
  await tile.hover();
  await a.mouse.down();
  await a.waitForFunction(()=>[...document.querySelectorAll('[title="@artist"]')].some(el=>getComputedStyle(el.parentElement).opacity==="1"),null,{timeout:2500});
  await a.mouse.up();
  assert.equal(await a.getByRole("button",{name:"Open GIF preview"}).count(),0);
  assert.equal(await a.getByRole("button",{name:/GIF credit/}).count(),0);
  assert.deepEqual(calls, [{ path:"/v1/gifs/trending", q:null, offset:0, key:"fixture-only" }]);
  await click(a,"😂 Haha");
  await a.getByText("Load more", {exact:true}).waitFor();
  assert.equal(calls.at(-1).q,"😂");
  const field = a.getByRole("textbox", {name:"Search GIFs", exact:true});
  assert.equal(await field.count(),0);
  assert.equal(await a.getByText("Choose GIFs").count(),0);
  await click(a,"Search GIFs");
  const swipe = async direction => {
    const rect = await a.locator(".media-search-tabs").boundingBox();
    const x = rect.x + rect.width/2, y = rect.y + rect.height/2;
    await a.mouse.move(x,y);
    await a.mouse.down();
    await a.mouse.move(x + direction*90,y,{steps:5});
    await a.mouse.up();
  };
  await swipe(-1);
  const stickerSearch = a.getByRole("textbox",{name:"Search stickers", exact:true});
  await stickerSearch.fill("private sticker search");
  await swipe(1);
  assert.equal(await field.inputValue(),"");
  await field.fill("h");
  await field.fill("Hi & 😀");
  await a.waitForFunction(() => document.querySelector('[aria-label="Send GIF Hello"]'));
  assert.deepEqual(calls.filter(c=>c.q).map(c=>c.q),["😂","Hi & 😀"]);
  await click(a, "Load more");
  await a.getByRole("button",{name:"Send GIF Second"}).waitFor();
  assert.equal(calls.at(-1).offset,1);
  await field.fill("missing");
  await a.getByText("No GIFs found.").waitFor();
  await field.fill("limited");
  await a.getByText(/GIPHY rate limit/).waitFor();
  await a.context().setOffline(true);
  await a.getByText("Offline. Connect to browse GIPHY.").waitFor();
  await field.fill("hello");
  await a.context().setOffline(false);
  await click(a,"Send GIF Hello");
  await b.getByRole("button",{name:"Open GIF preview", exact:true}).waitFor();
  assert.equal(await b.getByText(media).count(),0);
  const drawn = () => {
    const frame = document.querySelector('[aria-label="Open GIF preview"] canvas');
    return frame && (frame.style.background || frame.getContext("2d").getImageData(0,0,frame.width,frame.height).data.some(Boolean));
  };
  await a.waitForFunction(drawn);
  await click(a,"Open GIF preview");
  const sent = a.getByRole("dialog",{name:"GIF preview"});
  await sent.getByText("You",{exact:true}).waitFor();
  await a.keyboard.press("Escape");
  await sent.waitFor({state:"detached"});
  assert.equal(await field.count(),0);
  await b.waitForFunction(drawn);
  const bubble = a.locator("[data-message-bubble]").filter({has:a.locator('canvas[aria-label="GIF"]')}).first();
  const compose = a.locator('textarea[aria-label="Message"]');
  await compose.fill("Unsent draft");
  const height = (await bubble.boundingBox()).height;
  await bubble.press("Space");
  await a.locator(".message-row--selected").waitFor();
  assert.equal((await bubble.boundingBox()).height,height);
  const band = await a.locator(".message-row--selected").evaluate(el=>{
    const css=getComputedStyle(el,"::before");
    return [css.top,css.bottom,css.borderRadius,css.boxShadow.includes(innerWidth+"px")];
  });
  assert.deepEqual(band,["-3px","-3px","0px",true]);
  await click(a,"Edit caption");
  await a.getByLabel("Close selection").waitFor({state:"detached"});
  assert.equal(await a.locator(".message-row--selected").count(),0);
  assert.equal(await compose.inputValue(),"");
  await compose.fill(marker+" caption");
  await click(a,"Save edit");
  await b.getByText(marker+" caption",{exact:true}).waitFor();
  assert.equal(await compose.inputValue(),"Unsent draft");
  await bubble.press("Space");
  await click(a,"Edit caption");
  assert.equal(await compose.inputValue(),marker+" caption");
  await compose.fill("");
  await click(a,"Save edit");
  await b.getByText(marker+" caption",{exact:true}).waitFor({state:"detached"});
  await compose.fill("");
  await b.waitForFunction(drawn);
  console.log("PASS encrypted caption edit, clear, draft restoration and stable selection spacing");
  assert.ok(loads.some(([page,url]) => page === "b" && url === media));
  assert.equal(await b.getByText("@artist",{exact:true}).count(),0);
  const gif = b.getByRole("button",{name:"Open GIF preview",exact:true});
  const size = await gif.boundingBox();
  assert.ok(Math.abs(size.width / size.height - 1.2) < .02);
  assert.equal(await b.getByRole("button",{name:/GIF credit|Pause GIF/}).count(),0);
  assert.equal(await bubble.getByAltText("Powered By GIPHY").count(),0);
  assert.equal(await bubble.locator(".message-visual-overlay .message-metadata").count(),1);
  const viewer = b.getByRole("dialog",{name:"GIF preview"});
  const before = loads.length;
  await click(b,"Open GIF preview");
  await viewer.locator('canvas[aria-label="GIF"]').waitFor();
  await viewer.getByText("@artist",{exact:true}).waitFor();
  await viewer.getByRole("button",{name:"Pause GIF"}).click();
  await viewer.getByRole("button",{name:"Resume GIF"}).click();
  assert.equal(loads.length,before);
  assert.equal(await viewer.getByRole("button",{name:"Save GIF"}).count(),0);
  await click(b,"More reactions");
  await b.getByRole("dialog",{name:"Choose a reaction"}).waitFor();
  await b.keyboard.press("Escape");
  await click(b,"Open GIF preview");
  await b.evaluate(() => window.__whisperCloseMediaPreview());
  await viewer.waitFor({state:"detached"});
  await click(b,"Open GIF preview");
  await click(b,"React with ❤️");
  await a.locator(".message-reactions").filter({hasText:"❤️"}).first().waitFor();
  await click(b,"Open GIF preview");
  await viewer.getByRole("button",{name:"Reply",exact:true}).click();
  await b.getByText("Replying to: GIF",{exact:true}).waitFor();
  await b.locator("textarea:visible").first().fill(marker + " reply");
  await click(b,"Send message");
  await a.getByLabel("Jump to quoted message: GIF",{exact:true}).waitFor();
  await click(b,"Open GIF preview");
  await click(b,"Forward GIF");
  await b.getByText("Forward GIF to this verified chat?").waitFor();
  await click(b,"Forward");
  for (const page of [a,b]) {
    await page.getByRole("button",{name:"Open GIF preview",exact:true}).nth(1).waitFor();
    assert.equal(await page.getByRole("button",{name:"Pause GIF"}).count(),0);
  }
  await click(b,"Back to chats");
  await b.waitForFunction(()=>!document.documentElement.dataset.navigation);
  for (const [filter,empty] of [["groups","No groups"],["unread","No unread chats"],["all",null]]) {
    await b.locator('[data-filter-id="'+filter+'"]').click();
    const page = b.locator('[data-filter-page="'+filter+'"]:not([aria-hidden])');
    await page.waitFor();
    if (empty) await page.getByText(empty,{exact:true}).waitFor({timeout:4000});
  }
  await b.evaluate(()=>{
    window.openMotion = [];
    const animate = Element.prototype.animate;
    Element.prototype.animate = function(frames,options) {
      if (this.matches(".h-app")) window.openMotion.push(frames.map(frame=>frame.transform));
      return animate.call(this,frames,options);
    };
  });
  await b.locator('[data-room^="mls-fixture-"] button').first().click();
  await b.waitForFunction(drawn);
  await b.waitForFunction(()=>!document.documentElement.dataset.navigation);
  assert.deepEqual(await b.evaluate(()=>window.openMotion),[["translateX(12px)","translateX(0)"]]);
  assert.equal(await b.locator(".private-chat-screen header").first().evaluate(el=>el.getBoundingClientRect().top),0);
  assert.equal(await b.getByRole("button",{name:"Open GIF preview",exact:true}).count(),2);
  assert.doesNotMatch(await b.locator(".private-chat-screen header").first().innerText(),/encrypted|MLS staging/i);
  console.log("PASS empty Home filters, live chat transition and no encryption subtitle on chat reopen");
  for (const page of [a,b]) {
    assert.equal(await page.getByRole("button",{name:"Load GIF",exact:true}).count(),0);
    await page.waitForFunction(drawn);
  }
  console.log("PASS automatic GIFs with previous off and manual settings");
  if (!await a.getByRole("button",{name:"Stickers",exact:true}).isVisible()) await click(a,"Insert emoji");
  await click(a,"Stickers");
  await click(a,"Search stickers");
  const stickerQuery = a.getByRole("textbox",{name:"Search stickers"});
  assert.equal(await stickerQuery.inputValue(),"");
  await stickerQuery.fill("frog");
  await a.getByRole("button",{name:"Send Sprout Cool sticker"}).waitFor();
  await click(a,"GIF");
  await a.getByText("Load more",{exact:true}).waitFor();
  assert.equal(await field.inputValue(),"");
  assert.equal(calls.some(call=>call.q === "frog"),false);
  for (const client of [a,b]) assert.equal(await client.evaluate(async () => {
    for (const key of await caches.keys()) {
      if ((await (await caches.open(key)).keys()).some(r => new URL(r.url).hostname.endsWith(".giphy.com"))) return true;
    }
    return false;
  }),false);
  const replyBubble=b.locator("[data-message-bubble]").filter({hasText:marker+" reply"}).first();
  await replyBubble.click({button:"right"});
  await b.getByLabel("Close selection").waitFor();
  await b.locator('[data-reaction-picker] button[aria-label^="React "]').first().click();
  await b.getByLabel("Close selection").waitFor({state:"detached"});
  await b.locator("[data-reaction-picker]").waitFor({state:"detached"});
  assert.equal(await b.locator(".message-row--selected").count(),0);
  await replyBubble.locator("xpath=ancestor::*[contains(@class,'message-column')][1]").locator(".message-reactions").waitFor();
  await click(b,"Back to chats");
  await b.locator("[data-room]").filter({hasText:"GIF"}).first().waitFor();
  await click(b,"Account menu");
  await click(b,"Storage");
  await b.getByText("Clear device downloads",{exact:true}).waitFor();
  assert.equal(await b.getByText(/Turn off GIPHY|Load GIFs automatically|^GIFs$/).count(),0);
  await click(b,"Back");
  await click(b,"Help center");
  await b.getByText("Getting started",{exact:true}).waitFor();
  assert.equal(await b.getByRole("searchbox").count(),0);
  assert.equal(await b.locator("details summary").count(),14);
  await b.locator("summary").filter({hasText:"What does GIPHY see?"}).click();
  await b.getByText("GIPHY receives your IP address when a GIF loads.",{exact:true}).waitFor();
  await b.getByText("It receives your search words when you search for GIFs.",{exact:true}).waitFor();
  await b.locator("summary").filter({hasText:"How do I create or join a group?"}).click();
  await b.getByText(/Private groups support up to 25 people/).waitFor();
  await b.locator("summary").filter({hasText:"A security code changed"}).click();
  await b.getByText(/Encryption to compare codes/).waitFor();
  await b.locator("summary").filter({hasText:"Which messages are encrypted?"}).click();
  await b.getByText(/Older messages may still be readable by the server/).waitFor();
  assert.equal(await b.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  await click(b,"Back");
  await click(b,"Back");
  console.log("PASS Storage without GIF controls and 14 expandable Help center answers without search");
  console.log("PASS GIPHY autoplay and pause/resume, trending, debounce, pagination, offline/empty/429, MLS send, private receiving, unchanged media URL, fullscreen without refetch, back, reactions, reply, forward and chat list");
}
