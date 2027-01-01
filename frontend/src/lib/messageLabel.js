import { gifLabel } from "./giphy.js";

export function messageLabel(row) {
  if (!row || row.deleted || row.hidden) return "";
  if (row.stickerId || row.media?.kind === "m.sticker") return "Sticker";
  return gifLabel(row);
}
