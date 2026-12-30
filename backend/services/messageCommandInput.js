const { createHash } = require("node:crypto");
const { protectedDestination } = require("./roomPermissions");
const { promisify } = require("node:util");
const gunzip = promisify(require("node:zlib").gunzip);

const wireLimit = 3 * 1024 * 1024;
const mediaLimit = 15 * 1024 * 1024;
const objectId = /^[a-f0-9]{24}$/i;
const operationId = /^[a-zA-Z0-9-]{1,80}$/;
const attachmentTypes = new Set(["image/jpeg", "image/png", "image/webp", "image/gif", "video/mp4", "video/webm", "application/pdf", "text/plain"]);
let decompressing = 0;

function commandError(status, message) {
  return Object.assign(new Error(message), { status });
}

async function decompressMedia(input) {
  if (decompressing >= 4) throw commandError(503, "Upload processing is busy. Please retry.");
  decompressing++;
  try { return await gunzip(input, { maxOutputLength: mediaLimit }); }
  catch { throw commandError(400, "The compressed upload could not be opened."); }
  finally { decompressing--; }
}

async function parseMessageCommand(body, wireBytes) {
  const { id, kind, room, targetId, replyToId, mediaGroupId, baseText } = body || {};
  if (protectedDestination(room) || (body?.protocol != null && body.protocol !== "legacy"))
    throw commandError(400, "Unsupported room protocol.");
  if (typeof id !== "string" || !operationId.test(id) || typeof room !== "string" || !room || room.length > 200 ||
      !["text", "attachment", "voice", "forward", "edit", "delete", "hide"].includes(kind))
    throw commandError(400, "Invalid message operation.");
  const targetRequired = ["forward", "edit", "delete", "hide"].includes(kind);
  if ((targetRequired && (typeof targetId !== "string" || !objectId.test(targetId))) ||
      (replyToId != null && (kind !== "text" || typeof replyToId !== "string" || !objectId.test(replyToId))) ||
      (mediaGroupId != null && (kind !== "attachment" || typeof mediaGroupId !== "string" || !operationId.test(mediaGroupId))))
    throw commandError(400, "Invalid message reference.");
  if (kind === "edit" && (typeof baseText !== "string" || baseText.length > 2000))
    throw commandError(400, "The original message text is required.");
  if (body.text != null && typeof body.text !== "string") throw commandError(400, "Invalid message text.");
  const text = body.text?.trim() || "";
  if (text.length > 2000 || (["text", "edit"].includes(kind) && !text)) throw commandError(400, "Enter up to 2000 characters.");

  let bytes, name, mimeType, duration, contentHash;
  if (kind === "voice" || kind === "attachment") {
    const { binary, encoding } = body;
    if (!Buffer.isBuffer(wireBytes) && (typeof binary !== "string" || !binary.length ||
        binary.length > Math.ceil(wireLimit / 3) * 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(binary)))
      throw commandError(400, "Invalid media upload.");
    if (![undefined, "gzip"].includes(encoding)) throw commandError(400, "Invalid media encoding.");
    const input = Buffer.isBuffer(wireBytes) ? wireBytes : Buffer.from(binary, "base64");
    if (!input.length || input.length > wireLimit || (kind === "attachment" && input.length === wireLimit) ||
        (encoding === "gzip" && input.length === wireLimit)) throw commandError(413, "The upload is too large.");
    bytes = encoding === "gzip" ? await decompressMedia(input) : input;
    if (!bytes.length) throw commandError(400, "The upload is empty.");
    mimeType = String(body.mimeType || "").toLowerCase().split(";")[0].slice(0, 100);
    if (kind === "attachment") {
      if (!attachmentTypes.has(mimeType)) throw commandError(400, "Send a supported image, video, PDF, or text file.");
      name = String(body.name || "file").replace(/[\\/\r\n]/g, "_").slice(0, 120);
    } else {
      if (!mimeType.startsWith("audio/") && !mimeType.startsWith("video/")) throw commandError(400, "Invalid voice message.");
      duration = Math.max(1, Math.round(Number(body.duration) || 0));
      if (duration > 125) throw commandError(400, "Voice messages can be at most 2 minutes long.");
    }
    contentHash = createHash("sha256").update(bytes).digest("hex");
  }
  const target = targetRequired ? targetId.toLowerCase() : undefined;
  const replyTo = replyToId?.toLowerCase();
  const fingerprint = createHash("sha256").update(JSON.stringify([
    kind, room, target, replyTo, mediaGroupId, text, kind === "edit" ? baseText : null, name, mimeType, duration, contentHash,
  ])).digest("hex");
  return { id, kind, room, target, replyTo, mediaGroupId, text, baseText, name, mimeType, duration, bytes, fingerprint };
}

module.exports = { parseMessageCommand, commandError, decompressMedia };
