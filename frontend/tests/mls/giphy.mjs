import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

export async function checkGiphy(a, b, marker, owner) {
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
  await a.getByText("@artist",{exact:true}).waitFor();
  assert.equal(await a.getByRole("button",{name:/GIF credit/}).count(),0);
  assert.deepEqual(calls, [{ path:"/v1/gifs/trending", q:null, offset:0, key:"fixture-only" }]);
  await click(a,"😂 Haha");
  await a.getByText("Load more", {exact:true}).waitFor();
  assert.equal(calls.at(-1).q,"😂");
  const field = a.getByRole("textbox", {name:"Search GIFs", exact:true});
  assert.equal(await field.count(),0);
  assert.equal(await a.getByText("Choose GIFs").count(),0);
  await click(a,"Search GIFs");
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
  assert.match(await a.locator(".message-row--selected").evaluate(el=>getComputedStyle(el).boxShadow),/1px/);
  await click(a,"Edit caption");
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
  await b.getByText("@artist",{exact:true}).waitFor();
  assert.equal(await b.getByRole("button",{name:/GIF credit|Pause GIF/}).count(),0);
  assert.equal(await bubble.getByAltText("Powered By GIPHY").count(),0);
  assert.equal(await bubble.locator(".message-visual-overlay .message-metadata").count(),1);
  const viewer = b.getByRole("dialog",{name:"GIF preview"});
  const before = loads.length;
  await click(b,"Open GIF preview");
  await viewer.locator('canvas[aria-label="GIF"]').waitFor();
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
  await a.evaluate(account => {
    const key = "whisper:giphy:" + account;
    localStorage.setItem(key,"manual");
    window.dispatchEvent(new Event("whisper:gif-privacy"));
  },owner);
  await a.getByRole("button",{name:"Load GIF",exact:true}).nth(1).waitFor();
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
  if (await b.getByLabel("Close selection").isVisible()) await click(b,"Close selection");
  await click(b,"Back to chats");
  await b.locator("[data-room]").filter({hasText:"GIF"}).first().waitFor();
  console.log("PASS GIPHY autoplay and pause/resume, trending, debounce, pagination, offline/empty/429, MLS send, private receiving, unchanged media URL, fullscreen without refetch, back, reactions, reply, forward and chat list");
}
