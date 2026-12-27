import assert from "node:assert/strict";
import { test } from "node:test";
import { formatMediaDuration, senderHue, standaloneEmojiCount } from "../src/lib/messageLayout.js";

test("emoji layout counts complete Unicode graphemes and keeps mixed text in the normal layout", () => {
  for (const value of ["👍🏽", "🇮🇳", "1️⃣", "👨‍👩‍👧‍👦", "❤️", "🏳️‍🌈"]) {
    assert.equal(standaloneEmojiCount(value), 1, value);
  }
  assert.equal(standaloneEmojiCount("👍🏽 🇮🇳\n❤️"), 3);
  for (const value of ["", "Hi 🙂", "🙂!", "🙂🙂🙂🙂", "©", "🇮"]) {
    assert.equal(standaloneEmojiCount(value), 0, value);
  }
});

test("group colors are stable and media duration is formatted consistently", () => {
  assert.equal(senderHue("account-one"), senderHue("account-one"));
  assert.notEqual(senderHue("account-one"), senderHue("account-two"));
  assert.equal(formatMediaDuration(62), "1:02");
});
