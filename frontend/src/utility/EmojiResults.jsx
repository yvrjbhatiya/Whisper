import { memo, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { FiClock, FiSmile, FiCoffee, FiSun, FiTruck, FiFlag, FiHeart, FiDribbble, FiFeather } from "react-icons/fi";
import { emojis } from "emoji-picker-react/dist/data/emojis-en.json";

const glyph = id => String.fromCodePoint(...id.split("-").map(code => parseInt(code, 16)));
const groups = [
  ["recent", "Recents", FiClock],
  ["smileys_people", "Smileys & People", FiSmile],
  ["animals_nature", "Animals & Nature", FiFeather],
  ["food_drink", "Food & Drink", FiCoffee],
  ["activities", "Activities", FiDribbble],
  ["travel_places", "Travel & Places", FiTruck],
  ["objects", "Objects", FiSun],
  ["symbols", "Symbols", FiHeart],
  ["flags", "Flags", FiFlag],
];
const catalog = Object.values(emojis).flat().map(({ u, n }) => ({
  id: u, emoji: glyph(u), name: n.at(-1), keywords: n.join(" "),
}));
const byId = new Map(catalog.map(item => [item.id, item]));
const variants = new Map();
for (const item of emojis.smileys_people) {
  for (const id of item.v || []) {
    const variant = { ...byId.get(item.u), id, emoji: glyph(id) };
    byId.set(id, variant);
    variants.set(id, item);
  }
  if (item.v?.length) variants.set(item.u, item);
}

function recent(ids) {
  return ids.map(id => byId.get(id) || byId.get(id + "-fe0f")).filter(Boolean);
}

export const EmojiGrid = memo(function EmojiGrid({ edit, ids }) {
  const box = useRef(null);
  const [width, setWidth] = useState(360);
  const [tones, setTones] = useState(null);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width) setWidth(entry.contentRect.width);
    });
    observer.observe(box.current);
    return () => observer.disconnect();
  }, []);
  const columns = Math.max(6, Math.floor(width / 43));
  const rows = useMemo(() => {
    const result = [];
    for (const [key, label] of groups) {
      const items = key === "recent" ? recent(ids) : emojis[key].map(item => byId.get(item.u));
      if (!items.length) continue;
      result.push({ key, label });
      for (let i = 0; i < items.length; i += columns) result.push({ key, items: items.slice(i, i + columns) });
    }
    return result;
  }, [columns, ids]);
  const list = useVirtualizer({
    count: rows.length, getScrollElement: () => box.current, estimateSize: () => 43,
    initialRect: { width: 360, height: 270 }, overscan: 3,
  });
  const active = rows[list.range?.startIndex || 0]?.key;
  return <div className="emoji-grid relative flex h-full flex-col">
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain scrollbar-hidden" ref={box} onScroll={() => tones && setTones(null)}>
      <div className="relative" style={{ height: list.getTotalSize() }}>
        {list.getVirtualItems().map(({ index, start }) => {
          const row = rows[index];
          return <div key={index} className="absolute inset-x-0 grid items-center" style={{
            top: start, height: 43, gridTemplateColumns: row.items ? "repeat(" + columns + ",1fr)" : undefined,
          }}>
            {row.label ? <span className="px-3 text-sm font-semibold text-ink-600 dark:text-neutral-300">{row.label}</span> :
              row.items.map(item => <button key={item.id} type="button" aria-label={"Insert " + item.name}
                className="h-full text-[clamp(25px,8vw,34px)] leading-none active:scale-90"
                onContextMenu={event => {
                  event.preventDefault();
                  const group = variants.get(item.id);
                  if (group) setTones([group.u, ...group.v]);
                }}
                onClick={() => { if (!tones) edit(item.emoji); setTones(null); }}>{item.emoji}</button>)}
          </div>;
        })}
      </div>
    </div>
    {tones && <div className="absolute inset-x-1 top-1 flex justify-around rounded-xl bg-white p-2 text-2xl shadow dark:bg-coal-raised">
      {tones.map(id => <button type="button" key={id} onClick={() => { edit(glyph(id)); setTones(null); }}>{glyph(id)}</button>)}
    </div>}
    <div className="epr-category-nav flex shrink-0 justify-around py-1 text-ink-500 dark:text-neutral-400">
      {groups.map(([key, label, Icon]) => <button key={key} type="button" aria-label={label} aria-pressed={key === active}
        className="grid h-9 flex-1 place-items-center rounded-full aria-pressed:bg-iris-500/15 aria-pressed:text-iris-600 dark:aria-pressed:text-iris-300"
        onClick={() => list.scrollToIndex(Math.max(0, rows.findIndex(row => row.key === key)), { align: "start" })}>
        <Icon size={21} />
      </button>)}
    </div>
  </div>;
});

export default function EmojiResults({ term, ids, edit }) {
  const row = useRef(null);
  const results = useMemo(() => {
    if (!term) return [...new Set([...recent(ids), ...catalog.slice(0, 24)])];
    const words = term.split(/\s+/);
    return catalog.filter(item => item.emoji === term || words.every(word => item.keywords.includes(word)));
  }, [term, ids]);
  const list = useVirtualizer({
    horizontal: true, count: results.length, getScrollElement: () => row.current,
    estimateSize: () => 56, overscan: 3, initialRect: { width: 420, height: 68 },
  });
  return <div ref={row} className="emoji-results scrollbar-hidden" aria-label="Search results">
    {results.length ? <div className="relative h-full" style={{ width: list.getTotalSize() }}>
      {list.getVirtualItems().map(({ index, start }) => {
        const item = results[index];
        return <button key={item.id} type="button" className="absolute top-0 grid h-full w-14 place-items-center"
          style={{ left: start }} aria-label={"Insert " + item.name} onClick={() => edit(item.emoji)}>
          {item.emoji}
        </button>;
      })}
    </div> : <span role="status" className="grid h-full place-items-center text-sm text-ink-500 dark:text-neutral-400">No matches</span>}
  </div>;
}
