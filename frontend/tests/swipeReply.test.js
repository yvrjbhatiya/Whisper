import { test } from "node:test";
import assert from "node:assert/strict";
import { replyOffset, shouldReply } from "../src/lib/swipeReply.js";

test("swipe follows the finger, resists after 64px and stops at 100px", () => {
  assert.equal(replyOffset(-20), 0);
  assert.equal(replyOffset(40), 40);
  assert.equal(replyOffset(64), 64);
  assert.equal(replyOffset(104), 74);
  assert.equal(replyOffset(500), 100);
});
test("reply requires an uncancelled rightward swipe past the threshold", () => {
  assert.equal(shouldReply(63, 0, false), false);
  assert.equal(shouldReply(64, 0, false), true);
  assert.equal(shouldReply(90, 100, false), false);
  assert.equal(shouldReply(80, 0, true), false);
});
