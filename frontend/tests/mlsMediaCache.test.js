import test from "node:test";
import assert from "node:assert/strict";
import { evictions } from "../src/lib/mlsMediaCache.js";

test("media cache evicts by recency with independent byte and item limits", () => {
  const entries = Array.from({length:129}, (_,id) => ({id, bytes:1, time:id}));
  assert.deepEqual(evictions(entries), [0]);
  assert.deepEqual(evictions(entries.slice(0,12).map(item => ({...item, bytes:3*1024*1024}))), [118,117]);
});
