const segmenter = typeof Intl.Segmenter === "function"
  ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
  : null;
const emoji = /^(?:\p{Regional_Indicator}{2}|[#*0-9]\uFE0F?\u20E3|\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?(?:\u200D\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?)*(?:[\u{E0020}-\u{E007E}]+\u{E007F})?)$/u;

export function standaloneEmojiCount(text) {
  const value = String(text || "").trim();
  if (!segmenter || !/^[#*0-9\p{Regional_Indicator}\p{Extended_Pictographic}]/u.test(value)) return 0;
  let count = 0;
  for (const { segment } of segmenter.segment(value)) {
    if (!segment.trim()) continue;
    if (++count > 3 || !emoji.test(segment) || !/[\p{Emoji_Presentation}\uFE0F\u20E3\u200D]/u.test(segment)) return 0;
  }
  return count;
}

export function formatMediaDuration(seconds) {
  const rounded = Math.max(0, Math.round(seconds || 0));
  return `${Math.floor(rounded / 60)}:${String(rounded % 60).padStart(2, "0")}`;
}

export function senderHue(id = "") {
  const hues = [28, 49, 150, 183, 246, 292, 337];
  let hash = 0;
  for (const char of String(id)) hash = (Math.imul(hash, 31) + char.codePointAt(0)) >>> 0;
  return hues[hash % hues.length];
}
