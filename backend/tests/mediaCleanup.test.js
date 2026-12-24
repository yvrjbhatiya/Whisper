const { test } = require("node:test");
const assert = require("node:assert/strict");
const { removeUnreferencedMedia } = require("../services/mediaCleanup");

test("a failed message write only removes media confirmed to be unreferenced", async () => {
  const deleted = [];
  const media = { deleteOne: async (query) => deleted.push(query) };
  await removeUnreferencedMedia({ exists: async () => false }, media, "voice.id", "unused");
  await removeUnreferencedMedia({ exists: async () => true }, media, "voice.id", "saved");
  const originalError = console.error;
  console.error = () => {};
  try { await removeUnreferencedMedia({ exists: async () => { throw new Error("database unavailable"); } }, media, "voice.id", "unknown"); }
  finally { console.error = originalError; }
  assert.deepEqual(deleted, [{ _id: "unused" }]);
});
