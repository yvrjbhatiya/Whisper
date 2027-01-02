import { useState } from "react";
import { FiClock, FiGrid } from "react-icons/fi";
import { findStickers, recentStickers, stickerPacks } from "../lib/stickers";
import StickerArt from "./StickerArt";
import { importantDays } from "../lib/occasionStickers";

const categories = [...stickerPacks];
categories.splice(2,0,importantDays);

const filters = [["👋","Hi"],["😂","Haha"],["❤️","Love"],["😭","Sad"],["😮","Wow"],["🥳","Party"],["😎","Cool"],["👍","OK"]];

export function ReactionFilters({ value, onChange }) {
  return <div className="flex shrink-0 gap-1.5 overflow-x-auto overscroll-x-contain px-2 py-1 scrollbar-hidden">
    {filters.map(([emoji,label]) => <button type="button" key={label} aria-pressed={value === emoji}
      className="min-h-8 shrink-0 rounded-full border border-ink-400/20 bg-black/5 px-3 text-sm aria-pressed:bg-iris-500/20 dark:bg-black/25"
      onClick={() => onChange(value === emoji ? "" : emoji)}>{emoji} {label}</button>)}
  </div>;
}

export default function StickerPicker({ query, recentIds, send }) {
  const [pack, setPack] = useState("all");
  const [filter, setFilter] = useState("");
  const [pending, setPending] = useState(new Set());
  const term = query.trim() || filter;
  const recent = recentStickers(recentIds);
  const results = term && findStickers(term);
  const select = id => {
    setFilter("");
    setPack(id);
  };
  const choose = async item => {
    if (pending.has(item.id)) return;
    setPending(previous => new Set(previous).add(item.id));
    try { await send(item); }
    finally {
      setPending(previous => {
        const next = new Set(previous);
        next.delete(item.id);
        return next;
      });
    }
  };
  const tile = item => <button key={item.id} type="button" aria-label={"Send " + item.name + " sticker"}
    disabled={pending.has(item.id)} aria-busy={pending.has(item.id)} onClick={() => choose(item)}
    className="grid aspect-square w-full place-items-center rounded-xl p-1 transition-transform duration-100 active:scale-90 disabled:opacity-60 motion-reduce:transition-none">
    <StickerArt id={item.id} small />
  </button>;
  const grid = "grid grid-cols-5 gap-0.5 sm:grid-cols-7";
  const heading = "px-2 pb-0.5 pt-2 text-xs font-semibold text-ink-500 dark:text-neutral-400";
  const dock = (id, name, icon) => <button type="button" key={id} aria-label={name} aria-pressed={pack === id && !filter}
    onClick={() => select(id)}
    className="grid h-10 w-11 shrink-0 place-items-center rounded-full p-1 aria-pressed:bg-iris-500/20 aria-pressed:text-iris-600 dark:aria-pressed:text-iris-300">
    {icon}
  </button>;
  return <div className="sticker-picker flex min-h-0 flex-1 flex-col">
    <div className="picker-results min-h-0 flex-1 overflow-y-auto overscroll-y-contain px-1 scrollbar-hidden" key={query + ":" + pack}>
      {!query.trim() && <ReactionFilters value={filter} onChange={setFilter} />}
      {term ? results.length ? <div className={grid}>{results.map(tile)}</div> :
        <p role="status" className="p-3 text-center text-sm">No stickers found.</p> : <>
        {(pack === "recent" || (pack === "all" && recent.length > 0)) && <section aria-label="Recent stickers">
          <h3 className={heading}>Recent</h3>
          {recent.length ? <div className={pack === "recent" ? grid : "sticker-recent scrollbar-hidden"}>{recent.map(tile)}</div> :
            <p role="status" className="p-3 text-center text-sm">Stickers you send will appear here.</p>}
        </section>}
        {(pack === importantDays.id ? [importantDays] : stickerPacks.filter(item => pack === "all" || pack === item.id)).map(item => <section key={item.id}>
          <h3 className={heading}>{item.name}</h3>
          <div className={grid}>{item.items.map(tile)}</div>
        </section>)}
      </>}
    </div>
    {!query.trim() && <div className="flex shrink-0 items-center gap-1 overflow-x-auto border-t border-ink-400/20 px-2 scrollbar-hidden">
      {dock("recent","Recent stickers",<FiClock size={21} />)}
      {dock("all","All stickers",<FiGrid size={20} />)}
      {categories.map(item => dock(item.id, item.name + " pack", <StickerArt id={item.items[0].id} icon />))}
    </div>}
  </div>;
}
