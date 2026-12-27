import { test } from "node:test";
import assert from "node:assert/strict";
import { hasHistoryOverlap, mergeHistory } from "../src/lib/historyWindow.js";

test("cached history and the remote head merge chronologically without duplicate rows", () => {
  const timestamp = "2026-11-01T00:00:00Z";
  const older = [{ _id: "1" }, { _id: "2", timestamp }, { _id: "3", timestamp, text: "cached" }];
  const newer = [{ _id: "3", timestamp, text: "updated" }, { _id: "4", timestamp }];
  assert.equal(hasHistoryOverlap(older, newer), true);
  assert.equal(hasHistoryOverlap(older, newer.slice(1)), false);
  assert.deepEqual(mergeHistory(older, newer), [older[0], older[1], ...newer]);
});
