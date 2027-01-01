const limit = 16;
const key = account => "whisper:picker:" + account;
const empty = () => ({ emoji: [], gif: [], sticker: [] });

export function readPickerHistory(account) {
  const result = empty();
  if (!account) return result;
  try {
    const saved = JSON.parse(localStorage.getItem(key(account)));
    for (const group of Object.keys(result)) {
      if (Array.isArray(saved?.[group])) {
        result[group] = saved[group].filter(id => typeof id === "string" && id.length < 96).slice(0, limit);
      }
    }
  } catch { /* Local preferences may be unavailable. */ }
  return result;
}

export function sentEmojiIds(text) {
  if (!/\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u.test(text)) return [];
  const glyphs = text.match(/(?:\p{Regional_Indicator}{2}|[#*0-9]\ufe0f?\u20e3|\p{Extended_Pictographic}\ufe0f?\p{Emoji_Modifier}?(?:\u200d\p{Extended_Pictographic}\ufe0f?\p{Emoji_Modifier}?)*)/gu);
  return (glyphs || []).reverse().map(glyph => Array.from(glyph, c => c.codePointAt(0).toString(16)).join("-"));
}

export function recordPickerHistory(account, group, ids) {
  if (!account || !ids.length) return;
  const history = readPickerHistory(account);
  history[group] = [...new Set([...ids, ...history[group]])].slice(0, limit);
  try { localStorage.setItem(key(account), JSON.stringify(history)); } catch { /* Keep the current view usable. */ }
  return history;
}
