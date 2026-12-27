const assert = require("node:assert/strict");
const { test } = require("node:test");
const { gzipSync } = require("node:zlib");
const sharp = require("sharp");
const Attachment = require("../models/Attachment");
const Message = require("../models/Message");
const Room = require("../models/Room");
const { getAttachment } = require("../controllers/messageController");
const { sendMedia } = require("../controllers/messageCommandController");
const { parseMessageCommand } = require("../services/messageCommandInput");
const { thumbnail, validateAttachment } = require("../services/mediaPreview");

const id = "0123456789abcdef01234567";
const user = { _id: id, hiddenMessages: ["hidden"] };
const command = { id: "fixture-1", kind: "attachment", room: "chat", mimeType: "text/plain", name: "original.txt" };

function reply() {
  return {
    code: 200, headers: {},
    status(code) { this.code = code; return this; },
    set(key, value) { Object.assign(this.headers, typeof key === "string" ? { [key]: value } : key); return this; },
    send(body) { this.body = body; return this; },
    json(body) { return this.send(body); },
  };
}

test("image content is checked and simultaneous thumbnail requests share one bounded render", async () => {
  const source = await sharp({ create: { width: 1024, height: 512, channels: 3, background: "blue" } }).jpeg().toBuffer();
  await validateAttachment(source, "image/jpeg");
  await assert.rejects(validateAttachment(source, "image/png"), { status: 400 });
  await assert.rejects(validateAttachment(Buffer.from("not a pdf"), "application/pdf"), { status: 400 });
  let reads = 0;
  const loadBytes = async () => { reads++; return source; };
  const first = thumbnail(id, loadBytes);
  assert.equal(thumbnail(id, loadBytes), first);
  const { format, width, height } = await sharp(await first).metadata();
  assert.deepEqual({ format, width, height }, { format: "webp", width: 480, height: 240 });
  assert.equal((await sharp(source).metadata()).width, 1024);
  assert.equal(reads, 1);
});

test("binary and legacy uploads use the same idempotency fingerprint and preserve document bytes", async () => {
  const original = Buffer.from("Contents to preserve\r\n".repeat(200));
  const compressed = gzipSync(original);
  const raw = await parseMessageCommand({ ...command, encoding: "gzip" }, compressed);
  const old = await parseMessageCommand({ ...command, binary: original.toString("base64") });
  assert.equal(raw.fingerprint, old.fingerprint);
  assert.deepEqual(raw.bytes, original);
  assert.equal(raw.name, "original.txt");
});

test("binary upload checks current membership before unpacking compressed media", async (t) => {
  const memberCheck = t.mock.method(Room, "exists", async () => null);
  const metadata = Buffer.from(JSON.stringify({ ...command, encoding: "gzip" }));
  const length = Buffer.alloc(4);
  length.writeUInt32BE(metadata.length);
  const response = reply();
  await sendMedia({ body: Buffer.concat([length, metadata, Buffer.from("invalid gzip")]), user }, response);
  assert.equal(response.code, 403);
  assert.equal(memberCheck.mock.calls[0].arguments[0].members, id);
  const malformed = reply();
  await sendMedia({ body: Buffer.from("no frame"), user }, malformed);
  assert.equal(malformed.code, 400);
  assert.equal(memberCheck.mock.callCount(), 1);
});

test("downloads fetch bytes only after authorization and return originals and video ranges", async (t) => {
  let member = false;
  let visible = true;
  let mimeType = "image/gif";
  let data = Buffer.from("47494638396101000100800000000000ffffff21ff0b4e45545343415045322e30030100000021f904000a0000002c000000000100010000020244010021f904000a0000002c00000000010001000002024c01003b", "hex");
  assert.equal((await sharp(data, { animated: true }).metadata()).pages, 2);
  let reads = 0;
  t.mock.method(Attachment, "findById", () => ({
    select(fields) {
      if (fields === "data") { reads++; return { data }; }
      return { lean: async () => ({ _id: id, room: "chat", name: "my file", mimeType }) };
    },
  }));
  t.mock.method(Room, "findOne", () => ({ select: () => ({ lean: async () => ({ members: member ? [id] : [] }) }) }));
  const visibleCheck = t.mock.method(Message, "exists", async () => visible);
  const request = { params: { id }, query: { preview: "1" }, user, get: () => null };
  const denied = reply();
  await getAttachment(request, denied);
  assert.equal(denied.code, 403);
  assert.equal(reads, 0);
  member = true;
  visible = false;
  const hidden = reply();
  await getAttachment(request, hidden);
  assert.equal(hidden.code, 404);
  assert.equal(reads, 0);
  assert.deepEqual(visibleCheck.mock.calls[0].arguments[0]._id, { $nin: ["hidden"] });
  visible = true;
  const gif = reply();
  await getAttachment(request, gif);
  assert.deepEqual(gif.body, data);
  assert.equal(gif.headers["Cache-Control"], "private, no-store");
  mimeType = "video/mp4";
  data = Buffer.from("0123456789");
  const range = Object.assign([{ start: 2, end: 4 }], { type: "bytes" });
  const video = reply();
  await getAttachment({ ...request, get: () => "bytes=2-4", range: () => range }, video);
  assert.equal(video.code, 206);
  assert.equal(video.headers["Content-Range"], "bytes 2-4/10");
  assert.equal(video.body.toString(), "234");
});
