export function mediaType(mime, mode) {
  if (mode === "document") return "m.file";
  if (/^image\/(png|jpeg|webp|gif)$/.test(mime)) return mode === "sticker" ? "m.sticker" : "m.image";
  if (/^video\/(mp4|webm)$/.test(mime)) return "m.video";
  if (/^audio\/(ogg|mp4|webm|mpeg|wav)$/.test(mime)) return "m.audio";
  return "m.file";
}
