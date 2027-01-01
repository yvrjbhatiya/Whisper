import { gifLabel } from "./giphy.js";

export function captionable(row) {
  return Boolean(row && !row.deleted && !row.hidden && (row.privateFile || row.stickerId || gifLabel(row)));
}

export function mediaCaption(row) {
  if (!captionable(row)) return "";
  return row.caption ?? (row.privateFile && row.text !== row.media?.name ? row.text || "" : "");
}

export function messageLabel(row) {
  if (!row || row.deleted || row.hidden) return "";
  if (row.stickerId || row.media?.kind === "m.sticker") return "Sticker";
  return gifLabel(row);
}
