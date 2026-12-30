import test from "node:test";
import assert from "node:assert/strict";
import { chatAuthorized, ordinaryChat, ordinaryItems } from "../src/lib/chatLockPolicy.js";

test("lock initialization fails closed for links, previews and cached files", () => {
  assert.equal(chatAuthorized({ locked: null, granted: "private" }, "private"), false);
  assert.equal(ordinaryChat(null, "private"), false);
  assert.deepEqual(ordinaryItems([{ room: "private" }], null), []);
});

test("a grant permits one room but never exposes it in ordinary results", () => {
  const access = { locked: new Set(["first", "second"]), granted: "first" };
  assert.equal(chatAuthorized(access, "first"), true);
  assert.equal(chatAuthorized(access, "second"), false);
  assert.equal(chatAuthorized(access, "public"), true);
  assert.equal(chatAuthorized({ ...access, granted: "" }, "first"), false);
  assert.equal(ordinaryChat(access.locked, "first"), false);
  const items = [{room: "first", text: "search"}, {room: "public"}, {room: "second", file: "test"}];
  assert.deepEqual(ordinaryItems(items, access.locked), [items[1]]);
  assert.equal(ordinaryItems(items, new Set()), items);
});
