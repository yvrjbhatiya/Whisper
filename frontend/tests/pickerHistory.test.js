import assert from "node:assert/strict";
import { test } from "node:test";
import { readPickerHistory, recordPickerHistory, sentEmojiIds } from "../src/lib/pickerHistory.js";

test("sent emoji IDs keep modifiers and families together and exclude ordinary text", () => {
  assert.deepEqual(sentEmojiIds("hello 👋🏾 ❤️ and 👨‍👧"), ["1f468-200d-1f467", "2764-fe0f", "1f44b-1f3fe"]);
  assert.deepEqual(sentEmojiIds("just a message 23"), []);
});

test("picker recents are per-account, per-tab, newest first and bounded", () => {
  const data = new Map();
  const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value),
  } });
  try {
    recordPickerHistory("a", "gif", ["hello", "thanks", "love-you"]);
    recordPickerHistory("a", "gif", ["thanks"]);
    recordPickerHistory("a", "sticker", ["1f600"]);
    recordPickerHistory("a", "emoji", sentEmojiIds("never save this phrase 😀"));
    assert.deepEqual(readPickerHistory("a"), { gif: ["thanks", "hello", "love-you"], sticker: ["1f600"], emoji: ["1f600"] });
    assert.equal([...data.values()].join("").includes("never save"), false);
    assert.deepEqual(readPickerHistory("b").gif, []);
    recordPickerHistory("b", "emoji", Array.from({ length: 21 }, (_, i) => String(i)));
    assert.equal(readPickerHistory("b").emoji.length, 16);
    assert.deepEqual(readPickerHistory("a").emoji, ["1f600"]);
  } finally {
    if (previous) Object.defineProperty(globalThis, "localStorage", previous);
    else delete globalThis.localStorage;
  }
});
