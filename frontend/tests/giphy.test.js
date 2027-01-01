import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { gifLabel, isGiphyMedia, requestGifs, loadGif } from "../src/lib/giphy.js";
import { messageSearchText } from "../src/lib/timelineView.js";

const url = "https://media1.giphy.com/media/v1.Y2lk_abc-D/Gif123/giphy.gif?rid=gif&ct=g";

test("the app shell does not intercept GIF searches or media", async () => {
  const handlers = {};
  const worker = await readFile(new URL("../app-shell-worker.js", import.meta.url), "utf8");
  runInNewContext(worker, {
    __WHISPER_SHELL__: { cache: "fixture", files: ["index.html"] },
    registration: { scope: "https://whisper.invalid/" },
    addEventListener: (type, fn) => { handlers[type] = fn; }, URL,
  });
  for (const path of [url, "https://api.giphy.com/v1/gifs/trending"]) {
    handlers.fetch({ request: new Request(path), respondWith: () => assert.fail("intercepted GIPHY") });
  }
});

test("only complete HTTPS GIPHY media paths can render, and previews hide the URL", () => {
  assert.ok(isGiphyMedia(url));
  for (const invalid of [
    url.replace("https:", "http:"), url.replace(".com/", ".com.example/"), url.replace("media1", "other"),
    url.replace("media1", "user@media1"), url.replace("Gif123", ".."), url.replace("Gif123", "%2f"),
    url.replace(".gif?", ".html?"), url.replace("media/", "gifs/"), "hello " + url, url + "#fragment", url + "\n",
  ]) assert.equal(isGiphyMedia(invalid),false,invalid);
  assert.equal(gifLabel({text:url}), "GIF");
  assert.equal(gifLabel({text:url,deleted:true}), "");
  assert.equal(gifLabel({media:{info:{mimetype:"image/gif"}}}), "GIF");
  assert.equal(messageSearchText({ text:url, replyTo:{text:url} }).trim(), "gif gif");
});

test("API requests and media requests are direct, unchanged, no-store and fail closed", async t => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (location, init) => {
    calls.push(String(location));
    assert.equal(init.cache, "no-store");
    assert.equal(init.credentials,"omit");
    assert.equal(init.redirect, "error");
    assert.equal(init.referrerPolicy,"no-referrer");
    if (String(location) === url) return new Response("not a valid gif", { headers: { "content-type":"image/gif" } });
    return Response.json({ data:[{images:{original:{url}}}], pagination:{total_count:2} });
  });
  const result = await requestGifs("test","Hi & 😀",0);
  assert.equal(result.items[0].url,url);
  assert.equal(result.next,1);
  assert.equal(new URL(calls[0]).searchParams.get("q"), "Hi & 😀");
  await assert.rejects(loadGif(url),/unavailable/);
  assert.equal(calls[1],url);
  await assert.rejects(loadGif("https://example.com/a.gif"));
  assert.equal(calls.length,2);
});
