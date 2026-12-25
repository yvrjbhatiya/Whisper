import { test } from "node:test";
import assert from "node:assert/strict";
import { clearCachedHistory, getCachedHistory, removeCachedHistory, saveCachedHistory } from "../src/lib/historyCache.js";

test("cached histories are bounded, account-scoped, and removable", () => {
  const storage = new Map();
  globalThis.localStorage = { getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value), removeItem: (key) => storage.delete(key) };
  const messages = Array.from({ length: 205 }, (_, i) => ({ _id: String(i), room: "chat-a", text: String(i) }));
  messages.push({ _id: "pending", room: "chat-a", pendingState: "sending" });
  messages.push({ _id: "other", room: "chat-b" });
  saveCachedHistory("alice", "chat-a", messages);
  assert.equal(getCachedHistory("alice", "chat-a").length, 200);
  assert.equal(getCachedHistory("alice", "chat-a")[0]._id, "5");
  assert.equal(getCachedHistory("bob", "chat-a"), null);
  saveCachedHistory("bob", "chat-a", [{ _id: "b", room: "chat-a" }]);
  removeCachedHistory("alice", "chat-a");
  assert.equal(getCachedHistory("alice", "chat-a"), null);
  assert.equal(getCachedHistory("bob", "chat-a")[0]._id, "b");
  clearCachedHistory("bob");
  assert.equal(getCachedHistory("bob", "chat-a"), null);
});
