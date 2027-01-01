import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { validStickerId } from "../src/lib/stickerPacks.js";
import { importantDays, occasionPacks } from "../src/lib/occasionStickers.js";
import { stickerPacks, stickerById, recentStickers, findStickers } from "../src/lib/stickers.js";
import { messageLabel } from "../src/lib/messageLabel.js";
import { messageSearchText } from "../src/lib/timelineView.js";

test("sticker IDs are unique, path independent and backed by bundled WebPs or legacy emoji", async () => {
  const ids = new Set();
  for (const pack of stickerPacks) for (const item of pack.items) {
    assert.ok(validStickerId(item.id));
    assert.ok(!ids.has(item.id));
    ids.add(item.id);
    assert.equal(stickerById(item.id),item);
    if (pack.id === "emoji") continue;
    const data = await readFile(new URL("../public"+item.url,import.meta.url));
    assert.equal(data.toString("ascii",8,12),"WEBP");
    assert.ok(data.length < 100*1024);
  }
  assert.equal(stickerById("unknown.example"),undefined);
  for (const id of ["../abc","foo.hello.webp","emoji.😀","a./b","__proto__","https://example.com/s.webp","a."+"a".repeat(60),null,42]) {
    assert.equal(validStickerId(id),false);
    assert.equal(stickerById(id),undefined);
  }
});

test("50 unique bundled illustrations, ten in each category including shared important days", async () => {
  const artwork = new Set();
  for (const pack of [...occasionPacks,importantDays]) {
    assert.equal(new Set(pack.items.map(item => item.id)).size,10);
    for (const item of pack.items) {
      assert.equal(stickerById(item.id),item);
      assert.ok(findStickers(pack.name).includes(item));
      const data = await readFile(new URL("../public"+item.url,import.meta.url));
      artwork.add(data.toString("base64"));
      assert.equal(data.toString("ascii",12,16),"VP8X");
      assert.ok(data[20] & 0x10);
      assert.equal(data.readUIntLE(24,3)+1,320);
      assert.equal(data.readUIntLE(27,3)+1,320);
    }
  }
  assert.equal(artwork.size,50);
  assert.equal(findStickers("important days").length,10);
  assert.equal(findStickers("🎂").filter(item=>item.id==="birthday.cake").length,1);
  assert.equal(findStickers("diwali")[0].id,"festivals.diwali");
  assert.equal(findStickers("social battery")[0].id,"trending.battery");
});

test("sticker emoji and keyword search and recents resolve only known stickers", () => {
  assert.deepEqual(findStickers("🐸 COOL").map(item=>item.id),["sprout.cool"]);
  assert.deepEqual(findStickers("❤️ cat").map(item=>item.id),["mochi.love"]);
  assert.ok(findStickers("👍🏽").some(item=>item.id === "sprout.ok"));
  assert.deepEqual(findStickers("no such pack"),[]);
  assert.deepEqual(recentStickers(["1f600","mochi.love","emoji.1f600","other.none"]).map(item=>item.id),["emoji.1f600","mochi.love"]);
  assert.equal(messageLabel({media:{kind:"m.sticker"}}),"Sticker");
  assert.equal(messageLabel({stickerId:"other.none",deleted:true}),"");
  assert.equal(messageSearchText({stickerId:"other.none",replyTo:{stickerId:"other.none"}}).trim(),"sticker sticker");
});
