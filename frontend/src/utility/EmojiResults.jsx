import { useMemo, useRef } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { LuSticker } from "react-icons/lu";
import { emojis } from "emoji-picker-react/dist/data/emojis-en.json";

const glyph = id => String.fromCodePoint(...id.split("-").map(code => parseInt(code, 16)));
const catalog = Object.values(emojis).flat().map(({ u, n }) => ({
  id: u, emoji: glyph(u), name: n.at(-1), keywords: n.join(" "),
}));
const byId = new Map(catalog.map(item => [item.id, item]));

function recent() {
  try {
    const entries = JSON.parse(localStorage.getItem("epr_suggested") || "[]");
    return entries.filter(item => byId.has(item.original)).slice(0, 14);
  } catch {
    return [];
  }
}

function remember(id) {
  const entries = recent();
  const count = entries.find(item => item.unified === id)?.count || 0;
  const next = [{ original: id, unified: id, count: count + 1 }, ...entries.filter(item => item.unified !== id)];
  try { localStorage.setItem("epr_suggested", JSON.stringify(next.slice(0, 14))); } catch { /* Storage may be unavailable. */ }
}

function resultsFor(term, stickers) {
  if (!term) {
    const items = recent().map(item => byId.get(item.original));
    return [...new Set([...items, ...catalog.slice(0, 24)])];
  }
  const words = term.split(/\s+/);
  const matches = catalog.filter(item => item.emoji === term || words.every(word => item.keywords.includes(word)));
  const matchingStickers = stickers.filter(item => item.emoji === term || words.every(word => item.keywords.includes(word)));
  matches.splice(4, 0, ...matchingStickers);
  return matches;
}

export default function EmojiResults({ term, stickers, edit, sendSticker }) {
  const row = useRef(null);
  const results = useMemo(() => resultsFor(term, stickers), [term, stickers]);
  const list = useVirtualizer({
    horizontal: true,
    count: results.length,
    getScrollElement: () => row.current,
    estimateSize: () => 56,
    overscan: 3,
    initialRect: { width: 420, height: 68 },
  });
  return <div ref={row} className="emoji-results scrollbar-hidden" aria-label="Search results">
    {results.length ? <div className="relative h-full" style={{ width: list.getTotalSize() }}>
      {list.getVirtualItems().map(({ index, start }) => {
        const item = results[index];
        return <button key={item.id} type="button" className="absolute top-0 grid h-full w-14 place-items-center"
          style={{ left: start }} aria-label={item.sticker ? `Send ${item.emoji} sticker` : `Insert ${item.name}`}
          onClick={() => {
            if (item.sticker) return sendSticker(item.emoji);
            edit(item.emoji);
            remember(item.id);
          }}>
          {item.emoji}
          {item.sticker && <LuSticker size={16} className="absolute bottom-1 right-0 rounded bg-fog-50 text-ink-600 dark:bg-coal dark:text-iris-300" />}
        </button>;
      })}
    </div> : <span role="status" className="grid h-full place-items-center text-sm text-ink-500 dark:text-neutral-400">No matches</span>}
  </div>;
}
