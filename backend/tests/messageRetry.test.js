const { test } = require("node:test");
const assert = require("node:assert/strict");
const { matchesTextRetry } = require("../services/messageRetry");

test("text retries only reuse the matching message in the same conversation", () => {
  const message = { room: "chat-a", text: "hello" };
  assert.equal(matchesTextRetry(message, "chat-a", "hello"), true);
  assert.equal(matchesTextRetry(message, "chat-b", "hello"), false);
  assert.equal(matchesTextRetry(message, "chat-a", "different"), false);
  assert.equal(matchesTextRetry({ ...message, attachment: { id: "file" } }, "chat-a", "hello"), false);
  assert.equal(matchesTextRetry({ ...message, forwarded: true }, "chat-a", "hello"), false);
});
