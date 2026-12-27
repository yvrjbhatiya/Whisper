import assert from "node:assert/strict";
import { test } from "node:test";
import { searchCachedMessages } from "../src/lib/localSearch.js";
import { estimateMessageHeight, timelineKey } from "../src/lib/timelineView.js";
import { mergeHistory } from "../src/lib/historyWindow.js";

test("timeline identity survives confirmation and estimates wrapping and media", () => {
  const pending = { _id: "pending", userId: "me", clientMessageId: "client" };
  assert.equal(timelineKey(pending), timelineKey({ ...pending, _id: "server" }));
  assert.notEqual(timelineKey(pending), timelineKey({ ...pending, userId: "peer" }));
  assert.ok(estimateMessageHeight({ text: "long ".repeat(80) }) > estimateMessageHeight({ text: "Short" }));
  assert.ok(estimateMessageHeight({ attachment: { mimeType: "image/png" } }) > estimateMessageHeight({ voice: { id: "voice" } }));
});

test("cached search uses index boundaries, excludes tombstones and cancels between batches", async () => {
  const rows = Array.from({ length: 150 }, (_, index) => ({
    _id: String(150 - index), text: index % 2 ? "Round-trip" : "Other",
    ...(index === 1 && { deleted: true }),
  }));
  const boundaries = [];
  const store = { async readSearchBatch(rooms, size, before) {
    assert.deepEqual(rooms, ["chat"]);
    boundaries.push(before?._id);
    const start = before ? rows.indexOf(before) + 1 : 0;
    return [rows.slice(start, start + size)];
  } };
  const found = [];
  for await (const batch of searchCachedMessages(store, ["chat"], "UND-TR", { chat: true })) found.push(...batch);
  assert.deepEqual(boundaries, [undefined, "71"]);
  assert.equal(found.length, 74);
  assert.equal(found.some((row) => row.deleted), false);
  const controller = new AbortController();
  for await (const batch of searchCachedMessages(store, ["chat"], "trip", { chat: true, signal: controller.signal })) {
    assert.ok(batch.length);
    controller.abort();
  }
  assert.equal(boundaries.length, 3);
  assert.deepEqual(mergeHistory([{ _id: "1", text: "cached" }], [{ _id: "1", text: "remote" }]),
    [{ _id: "1", text: "remote" }]);
});
