import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

export async function checkGiphy(a, b, marker) {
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
  await a.getByText("Allow GIPHY", {exact:true}).waitFor();
  assert.equal(calls.length + loads.length, 0);
  await click(a, "Allow GIPHY");
  await a.getByText("Load more", {exact:true}).waitFor();
  assert.equal(await a.getByText("@artist",{exact:true}).count(),0);
  await click(a,"GIF credit: @artist");
  await a.getByText("@artist",{exact:true}).waitFor();
  await click(a,"GIF credit: @artist");
  assert.deepEqual(calls, [{ path:"/v1/gifs/trending", q:null, offset:0, key:"fixture-only" }]);
  const field = a.getByRole("textbox", {name:"Search GIFs", exact:true});
  assert.equal(await field.count(),0);
  assert.equal(await a.getByText("Choose GIFs").count(),0);
  await click(a,"Search GIFs");
  await field.fill("h");
  await field.fill("Hi & 😀");
  await a.waitForFunction(() => document.querySelector('[aria-label="Send GIF Hello"]'));
  assert.equal(calls.length,2);
  assert.equal(calls[1].q,"Hi & 😀");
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
  await b.getByRole("button",{name:"Load GIF", exact:true}).waitFor();
  assert.equal(await b.getByText(media).count(),0);
  await a.waitForFunction(() => document.querySelector('[aria-label="Open GIF preview"] img')?.naturalWidth > 0);
  await click(a,"Open GIF preview");
  const sent = a.getByRole("dialog",{name:"GIF preview"});
  await sent.getByText("You",{exact:true}).waitFor();
  await a.keyboard.press("Escape");
  await sent.waitFor({state:"detached"});
  assert.ok(loads.every(([page]) => page === "a"));
  assert.equal(await field.count(),0);
  await click(b,"Load GIF");
  await click(b,"Allow GIPHY");
  await b.waitForFunction(() => document.querySelector('[aria-label="Open GIF preview"] img')?.naturalWidth > 0);
  assert.ok(loads.some(([page,url]) => page === "b" && url === media));
  assert.equal(await b.getByText("@artist",{exact:true}).count(),0);
  await click(b,"GIF credit: @artist");
  await b.getByText("@artist",{exact:true}).waitFor();
  const viewer = b.getByRole("dialog",{name:"GIF preview"});
  const before = loads.length;
  await click(b,"Open GIF preview");
  await viewer.locator('img[alt="GIF"]').evaluate(img => img.decode());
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
  await a.getByRole("button",{name:"Stop GIF",exact:true}).nth(1).waitFor();
  await click(b,"Stop GIF");
  await b.getByRole("button",{name:"Load GIF",exact:true}).first().waitFor();
  await a.evaluate(() => {
    const key = Object.keys(localStorage).find(k => k.startsWith("whisper:giphy:"));
    localStorage.setItem(key,"manual");
    window.dispatchEvent(new Event("whisper:gif-privacy"));
  });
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
  console.log("PASS GIPHY consent, trending, debounce, pagination, offline/empty/429, MLS send, private receiving, unchanged media URL, fullscreen without refetch, back, reactions, reply, forward and chat list");
}
