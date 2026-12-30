import assert from "node:assert/strict";
import test from "node:test";
import { encryptPrivateAttachment, decryptPrivateAttachment } from "../src/lib/privateAttachment.js";

test("private media round trips exact bytes with independent per-upload secrets", async () => {
  const data = Uint8Array.of(0, 255, 23, 7, 0, 200);
  const file = new Blob([data], { type: "image/gif" });
  const first = await encryptPrivateAttachment(file);
  const second = await encryptPrivateAttachment(file);
  assert.equal(first.ciphertext.type, "application/octet-stream");
  assert.notDeepEqual(JSON.parse(first.descriptor).key, JSON.parse(second.descriptor).key);
  assert.deepEqual(await decryptPrivateAttachment(first.ciphertext, first.descriptor), data);
  await assert.rejects(decryptPrivateAttachment(first.ciphertext, second.descriptor));
  const corrupt = new Uint8Array(await first.ciphertext.arrayBuffer());
  corrupt[0] ^= 1;
  await assert.rejects(decryptPrivateAttachment(new Blob([corrupt]), first.descriptor));
});

test("private media rejects empty and oversized input before reading it", async () => {
  for (const file of [new Blob([]), new Blob([new Uint8Array(3 * 1024 * 1024 + 1)])]) {
    await assert.rejects(encryptPrivateAttachment(file), RangeError);
    await assert.rejects(decryptPrivateAttachment(file, "{}"), RangeError);
  }
});
