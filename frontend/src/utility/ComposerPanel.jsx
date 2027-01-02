import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { useReducedMotion } from "framer-motion";
import { FiX, FiArrowLeft, FiDelete, FiSearch, FiSmile } from "react-icons/fi";
import { LuSticker } from "react-icons/lu";
import { gifs, stickers } from "../lib/pickerMedia";
import { GiphyResults } from "./Giphy";
import StickerPicker, { ReactionFilters } from "./StickerPicker";
import Attachments from "./ComposerAttachments";
import PickerGrip from "./PickerGrip";
import "./composer.css";

const EmojiGrid = lazy(() => import("./EmojiResults").then(module => ({ default: module.EmojiGrid })));
const EmojiResults = lazy(() => import("./EmojiResults"));
const tabs = ["Emoji", "GIF", "Stickers"];
const prompts = ["Search emoji", "Search GIFs", "Search stickers"];

function MediaChoices({ tab, history, sendReaction, term, animate }) {
  const source = tab === 1 ? gifs : stickers;
  const recent = history[tab === 1 ? "gif" : "sticker"].map(id => source.find(item => item.id === id)).filter(Boolean);
  const searching = term !== undefined;
  const words = term?.split(/\s+/);
  const items = term ? source.filter(item => item.name === term || words.every(word => item.keywords.includes(word))) :
    [...new Set([...recent, ...source])];
  const render = item => <button type="button" key={item.id}
    aria-label={tab === 1 ? "Send " + item.name + " GIF" : "Send " + item.name + " sticker"}
    className={"grid shrink-0 place-items-center overflow-hidden rounded-xl text-4xl active:scale-95 " +
      (searching ? "h-full aspect-square" : tab === 1 ? "aspect-[6/5]" : "aspect-square")}
    onClick={() => sendReaction(item)}>
    {tab === 1 ? <img draggable="false" loading="lazy" decoding="async" className="h-full w-full object-contain"
      src={animate ? item.url : item.still} alt="" /> : item.name}
  </button>;
  if (searching) return <div className="emoji-results scrollbar-hidden" aria-label="Search results">
    {items.length ? <div className="flex h-full gap-2 px-2">{items.map(render)}</div> :
      <span role="status" className="grid h-full place-items-center text-sm">No matches</span>}
  </div>;
  const grid = tab === 1 ? "grid grid-cols-3 gap-1 sm:grid-cols-5" : "grid grid-cols-4 gap-1 sm:grid-cols-6";
  return <div className="scrollbar-hidden h-full overflow-y-auto overscroll-y-contain px-2 pb-2">
    {tab === 1 && !import.meta.env.VITE_GIPHY_KEY?.trim() &&
      <p className="pb-2 text-center text-xs">Online GIF search is not configured. Showing local GIFs.</p>}
    {recent.length > 0 && <section aria-label="Recents">
      <div className="py-2 text-sm font-semibold text-ink-600 dark:text-neutral-300">Recents</div>
      <div className={grid}>{recent.map(render)}</div>
      <div className="py-2 text-sm font-semibold text-ink-600 dark:text-neutral-300">{tab === 1 ? "GIFs" : "Stickers"}</div>
    </section>}
    <div className={grid}>{source.map(render)}</div>
  </div>;
}

function PickerSearch({ tab, edit, history, exitSearch, sendGiphy, stickerPacks, searching, openSearch, switchTab, ...props }) {
  const [queries, setQueries] = useState({});
  const query = queries[tab] || "";
  const setQuery = value => setQueries(previous => ({...previous, [tab]:value}));
  const swipe = useRef(null);
  const field = useRef(null);
  const [filter, setFilter] = useState("");
  const onlineGif = tab === 1 && Boolean(sendGiphy);
  const packView = tab === 2 && stickerPacks;
  const mediaSearch = onlineGif || packView;
  const selectTab = next => {
    if (next === tab) return;
    if (next === 1 ? sendGiphy : stickerPacks) openSearch(next);
    else {
      exitSearch();
      switchTab(next);
    }
  };
  const send = async item => {
    const input = field.current;
    const saved = await (packView ? props.sendReaction : sendGiphy)(item);
    if (saved && input && input === field.current) exitSearch();
  };
  const term = query.trim().toLowerCase();
  const preview = mediaSearch && searching;
  const gesture = preview ? {
    onPointerDown(event) {
      swipe.current = null;
      if (!event.isPrimary || event.button !== 0 || event.target.closest("input,.overflow-x-auto,.sticker-recent")) return;
      swipe.current = {id:event.pointerId, x:event.clientX, y:event.clientY};
    },
    onPointerMove(event) {
      const start = swipe.current;
      if (start?.id !== event.pointerId) return;
      const dx = Math.abs(event.clientX - start.x);
      const dy = Math.abs(event.clientY - start.y);
      if (dy > 9 && dy > dx) swipe.current = null;
      else if (dx > 10 && dx > dy * 1.3) event.currentTarget.setPointerCapture(event.pointerId);
    },
    onPointerCancel() { swipe.current = null; },
    onPointerUp(event) {
      const start = swipe.current;
      swipe.current = null;
      if (start?.id !== event.pointerId) return;
      const dx = event.clientX - start.x;
      if (Math.abs(dx) >= 32 && Math.abs(dx) > Math.abs(event.clientY - start.y) * 1.3)
        selectTab(dx < 0 ? 2 : 1);
    },
  } : {};
  return <div className="emoji-search flex h-full flex-col text-ink-700 dark:text-neutral-200" {...gesture}>
    {mediaSearch ? <div key={tab} className={"flex min-h-0 flex-1 flex-col" + (preview ? " media-search-content" : "")}
      style={{"--tab-offset":packView ? "16px" : "-16px"}}>
    {packView ? <StickerPicker query={query} recentIds={history.sticker} send={send} /> :
    <>
      {!searching && <ReactionFilters value={filter} onChange={setFilter} />}
      <GiphyResults key={searching ? query : filter} query={searching ? query : filter} send={send} active />
    </>}
    </div> : tab === 0 ? <Suspense fallback={<div className="flex-1" />}>
      <EmojiResults key={term} term={term} ids={history.emoji} edit={edit} />
    </Suspense> : <MediaChoices key={term} tab={tab} history={history} term={term} {...props} />}
    {preview && <div className="media-search-tabs relative -order-1 mx-3 mb-2 flex h-8 shrink-0 overflow-hidden rounded-full border border-ink-400/40 text-sm">
      <span className="composer-indicator absolute inset-y-0 left-0 w-1/2 bg-iris-500/15" style={{transform:packView ? "translateX(100%)" : "translateX(0)"}}/>
      <button type="button" onClick={() => selectTab(1)} aria-pressed={onlineGif}
        className="flex-1 font-bold opacity-60 aria-pressed:opacity-100">GIF</button>
      <button type="button" aria-label="Stickers" aria-pressed={packView} onClick={() => selectTab(2)}
        className="grid flex-1 place-items-center opacity-60 aria-pressed:opacity-100"><LuSticker size={20} /></button>
    </div>}
    {(!mediaSearch || searching) && <div className={"picker-search-bar flex h-11 shrink-0 items-center " + (mediaSearch ? "mx-3 mb-2 -order-2 rounded-full bg-black/5 dark:bg-black/70" : "")}>
      <button type="button" aria-label="Back to picker" onClick={() => {
        setQuery("");
        exitSearch();
      }} className="grid h-11 w-11 place-items-center"><FiArrowLeft size={21} /></button>
      <input autoFocus={!mediaSearch} ref={field} aria-label={prompts[tab]} placeholder={packView ? "Find new stickers" : prompts[tab]}
        maxLength={mediaSearch ? 50 : undefined}
        autoComplete="off" spellCheck={false} enterKeyHint="search" className="h-full min-w-0 flex-1 bg-transparent outline-none"
        value={query} onChange={event => setQuery(event.target.value)} />
      {query && <button type="button" aria-label="Clear search" className="grid h-11 w-11 place-items-center"
        onClick={() => { setQuery(""); field.current.focus({ preventScroll: true }); }}><FiX size={19} /></button>}
    </div>}
  </div>;
}

function EmojiPanel({ edit, surface, textOnly, history, sendReaction, sendGiphy, stickerPacks }) {
  const { tab = 0, search, openSearch, exitSearch, switchTab } = surface;
  const pager = useRef(null);
  const destination = useRef(null);
  const previousLayout = useRef("");
  const swipe = useRef(null);
  const reduce = useReducedMotion();
  const open = surface.mode === "emoji";
  const mediaSearch = (tab === 1 && Boolean(sendGiphy)) || (tab === 2 && stickerPacks);
  const animate = open && !reduce && tab === 1;
  const move = index => {
    const node = pager.current;
    if (index === tab && Math.abs(node.scrollLeft - index * node.clientWidth) < 1) return;
    destination.current = index;
    node.scrollTo({ left: index * node.clientWidth, behavior: reduce ? "instant" : "smooth" });
    switchTab(index);
  };
  useLayoutEffect(() => {
    const node = pager.current;
    const layout = !open ? "closed" : search ? "search" : "browse";
    const changed = previousLayout.current !== layout;
    previousLayout.current = layout;
    if (!changed && !search) return;
    destination.current = null;
    if (open && !search) node.scrollLeft = tab * node.clientWidth;
  }, [open, search, tab, mediaSearch]);
  const sync = event => {
    const node = event.currentTarget;
    if (!open || search || !node.clientWidth) return;
    const index = Math.max(0, Math.min(2, Math.round(node.scrollLeft / node.clientWidth)));
    if (destination.current !== null) {
      if (Math.abs(node.scrollLeft - destination.current * node.clientWidth) <= 1) destination.current = null;
      return;
    }
    if (index !== tab) switchTab(index);
  };
  const interrupt = () => {
    const node = pager.current;
    if (destination.current !== null && node.clientWidth) {
      destination.current = null;
      node.scrollTo({left:node.scrollLeft,behavior:"instant"});
      sync({currentTarget:node});
    }
  };
  return <div className="flex h-full flex-col">
    {!search && <div className="composer-tabs mx-auto flex w-full max-w-[540px] shrink-0 items-center justify-between">
      <button type="button" aria-label={prompts[tab]} onClick={() => openSearch(tab)}><FiSearch size={21} /></button>
      <div className="composer-segments relative flex rounded-full border border-fog-300 dark:border-white/20"
        onPointerDown={event => {
          if (event.isPrimary && event.button === 0 && !textOnly) swipe.current = event.clientX;
        }}
        onPointerCancel={() => { swipe.current = null; }}
        onPointerMove={event => {
          if (swipe.current !== null && Math.abs(event.clientX - swipe.current) > 10) {
            event.currentTarget.setPointerCapture(event.pointerId);
          }
        }}
        onPointerUp={event => {
          if (swipe.current === null) return;
          const dx = event.clientX - swipe.current;
          swipe.current = null;
          if (Math.abs(dx) > 24) move(Math.max(0, Math.min(2, tab - Math.sign(dx))));
        }}>
        <span className="pointer-events-none absolute inset-0 overflow-hidden rounded-full">
          <span className="composer-indicator absolute inset-y-0 left-0 w-1/3 bg-iris-500/15" style={{ transform: `translateX(${tab * 100}%)` }} />
        </span>
        {tabs.map((name, index) => <button key={name} type="button" aria-label={name} aria-pressed={tab === index}
          disabled={textOnly && index !== 0} onClick={() => move(index)}
          className={`relative flex-1 transition-colors ${tab === index ? "text-ink-900 dark:text-white" : "text-ink-500 dark:text-neutral-400"}`}>
          {index === 0 ? <FiSmile size={21} /> : index === 1 ? <span className="text-xs font-black tracking-wider">GIF</span> : <LuSticker size={21} />}
        </button>)}
      </div>
      <button type="button" aria-label="Backspace" onClick={() => edit("")}><FiDelete size={20} /></button>
    </div>}
    <div ref={pager} hidden={search} className="picker-pages min-h-0 flex-1 scrollbar-hidden"
      onPointerDown={interrupt} onWheel={interrupt} onScroll={sync}>
      <div aria-hidden={tab !== 0} inert={tab !== 0 ? "" : undefined}>
        <Suspense fallback={<div className="grid grid-cols-8 gap-y-2 overflow-hidden p-1 text-2xl">
          {stickers.slice(0, 24).map(({ name }) => <button type="button" key={name} onClick={() => edit(name)}>{name}</button>)}
        </div>}>
          <EmojiGrid edit={edit} ids={history.emoji} />
        </Suspense>
      </div>
      {!textOnly && [1, 2].map(index => <div key={index} aria-hidden={tab !== index} inert={tab !== index ? "" : undefined}>
        {open && !search && ((index === 1 ? sendGiphy : stickerPacks) ? (tab === index && <PickerSearch tab={index} searching={search}
          history={history} stickerPacks={stickerPacks} sendReaction={sendReaction}
          openSearch={openSearch} switchTab={switchTab} exitSearch={exitSearch} sendGiphy={sendGiphy} />) :
          <MediaChoices tab={index} history={history} animate={animate && !search} sendReaction={sendReaction} />)}
      </div>)}
    </div>
    {search && <PickerSearch tab={tab} exitSearch={exitSearch} edit={edit} history={history}
      searching sendGiphy={sendGiphy} stickerPacks={stickerPacks} openSearch={openSearch} switchTab={switchTab}
      animate={animate} sendReaction={sendReaction} />}
  </div>;
}

export default function ComposerPanel({ surface, ...props }) {
  const { slot, mode, panel } = surface;
  const active = Boolean(panel && mode === panel);
  const [usedEmoji, setUsedEmoji] = useState(false);
  useEffect(() => {
    if (
      usedEmoji ||
      Capacitor.getPlatform() !== "android" ||
      !window.requestIdleCallback
    )
      return;
    const id = window.requestIdleCallback(() => setUsedEmoji(true));
    return () => window.cancelIdleCallback(id);
  }, [usedEmoji]);
  const editRef = useRef(props.edit);
  useLayoutEffect(() => {
    editRef.current = props.edit;
    if (panel === "emoji") setUsedEmoji(true);
  }, [panel, props.edit]);
  const edit = useCallback((value) => editRef.current(value), []);
  return (
    <div
      ref={slot}
      className="composer-slot"
      data-attachments={panel === "attachments" && active}
      data-picker={panel && !surface.search ? surface.tall ? "tall" : "normal" : undefined}
      data-media-search={Boolean(surface.search && ((props.sendGiphy && surface.tab === 1) || (props.stickerPacks && surface.tab === 2)))}
      data-search-open={Boolean(surface.search)}
      onMouseDownCapture={(event) => {
        if (
          event.target.closest("button") &&
          slot.current.contains(document.activeElement)
        )
          event.preventDefault();
      }}
      inert={active ? undefined : ""}
      aria-hidden={!active}
    >
      {(panel || usedEmoji) && (
        <div className="composer-panel relative flex flex-col overflow-hidden rounded-t-[22px] bg-fog-50 dark:bg-coal">
          {panel && !surface.search && (
            <PickerGrip key={panel} surface={surface} />
          )}
          <div className="relative min-h-0 flex-1">
            {(panel === "emoji" || usedEmoji) && (
              <div
                className="absolute inset-0 composer-panel-content"
                hidden={panel !== "emoji"}
              >
                <EmojiPanel surface={surface} {...props} edit={edit} />
              </div>
            )}
            {panel === "attachments" && (
              <div className="absolute inset-0 composer-panel-content">
                <Attachments surface={surface} {...props} />
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
