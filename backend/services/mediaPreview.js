const sharp = require("sharp");
const { commandError } = require("./messageCommandInput");

const imageFormats = { "image/jpeg": "jpeg", "image/png": "png", "image/webp": "webp", "image/gif": "gif" };
const pending = new Map();
const inputOptions = { limitInputPixels: 25000000, failOn: "error" };

async function validateAttachment(bytes, mime) {
  if (imageFormats[mime]) {
    try {
      const { format, width, height } = await sharp(bytes, inputOptions).metadata();
      if (format === imageFormats[mime] && width && height && width * height <= inputOptions.limitInputPixels) return;
    } catch {}
  } else if (mime === "application/pdf" && bytes.subarray(0, 5).toString() === "%PDF-") return;
  else if (mime === "video/mp4" && bytes.subarray(4, 8).toString() === "ftyp") return;
  else if (mime === "video/webm" && bytes.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))) return;
  else if (mime === "text/plain") {
    try {
      if (!bytes.includes(0)) { new TextDecoder("utf-8", { fatal: true }).decode(bytes); return; }
    } catch {}
  }
  throw commandError(400, "The file contents do not match a supported format.");
}

function thumbnail(id, loadBytes) {
  if (!pending.has(id)) {
    if (pending.size >= 2) throw commandError(503, "Preview processing is busy.");
    const task = Promise.resolve().then(loadBytes).then(async (bytes) => {
      if (!bytes) throw commandError(404, "File not found.");
      try {
        return await sharp(bytes, inputOptions).rotate().resize(480, 480, { fit: "inside", withoutEnlargement: true })
          .webp({ quality: 75 }).toBuffer();
      } catch { throw commandError(422, "Preview unavailable."); }
    }).finally(() => pending.delete(id));
    pending.set(id, task);
  }
  return pending.get(id);
}

module.exports = { validateAttachment, thumbnail };
