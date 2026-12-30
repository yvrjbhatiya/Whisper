import { curves, motionTiming } from "../lib/motion";
import { lazy, memo, Suspense, useCallback, useLayoutEffect, useRef, useState } from "react";
import { AnimatePresence, motion as Motion, useIsPresent, useReducedMotion } from "framer-motion";
import { FiX, FiArrowLeft, FiDelete, FiImage, FiSearch, FiSmile } from "react-icons/fi";
import { LuSticker } from "react-icons/lu";
import Attachments from "./ComposerAttachments";
import PickerGrip from "./PickerGrip";
import "./composer.css";

const EmojiPicker = lazy(() => import("emoji-picker-react"));
const EmojiResults = lazy(() => import("./EmojiResults"));
const tabs = ["Emoji", "GIF", "Stickers"];
const stickers = ["😀", "🥳", "😂", "🥹", "😍", "😎", "🤔", "😭", "🙏", "👍", "❤️", "🔥", "💯", "🎉", "👀", "✨", "🫶", "😵‍💫", "☠️", "🤍", "💙", "🫡", "🙈", "😺"];
const stickerKeywords = [
  "smile happy", "party celebrate", "laugh tears joy", "sad tears", "love heart eyes", "cool sunglasses",
  "think", "cry sad", "pray thanks", "thumbs up yes", "red heart love", "fire hot",
  "hundred", "party celebrate", "eyes", "sparkle stars", "heart hands love", "dizzy",
  "skull death", "white heart love", "blue heart love", "salute", "monkey hide", "cat smile",
];
const searchableStickers = stickers.map((emoji, index) => ({
  id: "sticker-" + emoji, emoji, keywords: stickerKeywords[index], sticker: true,
}));
const categories = [
  { category: "suggested", name: "Recents" }, "smileys_people", "animals_nature", "food_drink",
  "activities", "travel_places", "objects", "symbols", "flags",
];

const movement = {
  enter: (direction) => ({ x: direction * 9, opacity: 0 }),
  visible: { x: 0, opacity: 1 },
  exit: (direction) => ({ x: -direction * 9, opacity: 0 }),
};

function TabContent({ direction, children }) {
  const present = useIsPresent();
  const reduce = useReducedMotion() || document.hidden;
  return <Motion.div className="absolute inset-0 overflow-hidden" inert={present ? undefined : ""} aria-hidden={!present}
    variants={movement} custom={direction} initial="enter" animate="visible" exit="exit"
    transition={{ duration: reduce ? 0 : motionTiming.tab / 1000, ease: curves.change }}>
    {children}
  </Motion.div>;
}

function EmojiSearch({ edit, sendSticker, exitSearch }) {
  const [query, setQuery] = useState("");
  const field = useRef(null);
  const term = query.trim().toLowerCase();
  return <div className="emoji-search flex h-full flex-col text-ink-700 dark:text-neutral-200">
    <Suspense fallback={<span role="status" className="grid flex-1 place-items-center text-sm">Loading emoji…</span>}>
      <EmojiResults key={term} term={term} stickers={searchableStickers} edit={edit} sendSticker={sendSticker} />
    </Suspense>
    <div className="flex h-11 shrink-0 items-center">
      <button type="button" aria-label="Back to picker" onClick={exitSearch} className="grid h-11 w-11 place-items-center"><FiArrowLeft size={21} /></button>
      <input autoFocus ref={field} aria-label="Search emoji and stickers" placeholder="Search emoji and stickers"
        autoComplete="off" spellCheck={false} enterKeyHint="search" className="h-full min-w-0 flex-1 bg-transparent outline-none"
        value={query} onChange={event => setQuery(event.target.value)} />
      {query && <button type="button" aria-label="Clear search" className="grid h-11 w-11 place-items-center"
        onClick={() => { setQuery(""); field.current.focus({ preventScroll: true }); }}><FiX size={19} /></button>}
    </div>
  </div>;
}

const EmojiGrid = memo(function EmojiGrid({ edit, theme }) {
  return <div className="emoji-grid relative h-full">
    <Suspense fallback={<div role="status" className="grid h-full place-items-center text-sm text-ink-500 dark:text-neutral-300">Loading emoji…</div>}>
      <EmojiPicker onEmojiClick={({ emoji }) => edit(emoji)} autoFocusSearch={false} searchDisabled
        categories={categories} suggestedEmojisMode="recent" theme={theme} emojiStyle="native"
        width="100%" height="100%" lazyLoadEmojis previewConfig={{ showPreview: false }} />
    </Suspense>
  </div>;
});

function EmojiPanel({ edit, choose, sendSticker, surface, textOnly }) {
  const { tab = 0, direction = 0, search, openSearch, exitSearch } = surface;
  const content = search ? 0 : tab;
  return <div className="flex h-full flex-col">
    {!search && <div className="composer-tabs mx-auto flex w-full max-w-[540px] shrink-0 items-center justify-between">
      <button type="button" aria-label="Search emoji and stickers" onClick={() => openSearch(tab)}><FiSearch size={21} /></button>
      <div className="composer-segments relative flex overflow-hidden rounded-full border border-fog-300 dark:border-white/20">
        <span className="composer-indicator absolute inset-y-0 left-0 w-1/3 bg-iris-500/15" style={{ transform: `translateX(${tab * 100}%)` }} />
        {tabs.map((name, index) => <button key={name} type="button" aria-label={name} aria-pressed={tab === index}
          disabled={textOnly && index === 1} onClick={() => surface.switchTab(index)}
          className={`relative flex-1 transition-colors ${tab === index ? "text-ink-900 dark:text-white" : "text-ink-500 dark:text-neutral-400"}`}>
          {index === 0 ? <FiSmile size={21} /> : index === 1 ? <span className="text-xs font-black tracking-wider">GIF</span> : <LuSticker size={21} />}
        </button>)}
      </div>
      <button type="button" aria-label="Backspace" onClick={() => edit("")}><FiDelete size={20} /></button>
    </div>}
    <div className="relative min-h-0 flex-1 overflow-hidden">
      <div className="motion-tab absolute inset-0" hidden={search || content !== 0}>
        <EmojiGrid edit={edit} theme={document.documentElement.classList.contains("dark") ? "dark" : "light"} />
      </div>
      <AnimatePresence initial={false} custom={direction}>
        {(search || content !== 0) && <TabContent key={search ? "search" : content} direction={direction}>
          {search && <EmojiSearch edit={edit} sendSticker={sendSticker} exitSearch={exitSearch} />}
          {content === 1 && <div className="flex h-full flex-col items-center justify-center gap-3">
            <span className="grid h-16 w-16 place-items-center rounded-2xl bg-iris-500/10 text-iris-600 dark:text-iris-300"><FiImage size={28} /></span>
            <button type="button" onClick={() => choose("GIF", true)} className="rounded-full bg-iris-500 px-5 py-2.5 font-semibold text-[#101820]">Choose GIFs</button>
          </div>}
          {content === 2 && <div className="scrollbar-hidden grid h-full grid-cols-4 content-start gap-2 overflow-y-auto overscroll-contain px-2 py-3 sm:grid-cols-6">
            {stickers.map((emoji) => <button key={emoji} type="button" onClick={() => sendSticker(emoji)} aria-label={`Send ${emoji} sticker`} className="grid aspect-square place-items-center rounded-2xl text-4xl transition hover:bg-fog-100 active:scale-90 dark:hover:bg-white/10">{emoji}</button>)}
          </div>}
        </TabContent>}
      </AnimatePresence>
    </div>
  </div>;
}

export default function ComposerPanel({ surface, ...props }) {
  const { slot, mode, panel } = surface;
  const active = Boolean(panel && mode === panel);
  const [usedEmoji, setUsedEmoji] = useState(false);
  const editRef = useRef(props.edit);
  useLayoutEffect(() => {
    editRef.current = props.edit;
    if (panel === "emoji") setUsedEmoji(true);
  }, [panel, props.edit]);
  const edit = useCallback(value => editRef.current(value), []);
  return <div ref={slot} className="composer-slot" data-search-open={Boolean(surface.search)}
    onMouseDownCapture={(event) => {
      if (event.target.closest("button") && slot.current.contains(document.activeElement)) event.preventDefault();
    }} inert={active ? undefined : ""} aria-hidden={!active}>
    {(panel || usedEmoji) && <div className="composer-panel relative flex flex-col overflow-hidden rounded-t-[22px] bg-fog-50 dark:bg-[#13191c]">
      {panel && !surface.search && <PickerGrip key={panel} slot={slot} close={surface.close} />}
      <div className="relative min-h-0 flex-1">
        {(panel === "emoji" || usedEmoji) && <div className="absolute inset-0 composer-panel-content" hidden={panel !== "emoji"}>
          <EmojiPanel surface={surface} {...props} edit={edit} />
        </div>}
        {panel === "attachments" && <div className="absolute inset-0 composer-panel-content">
          <Attachments surface={surface} {...props} />
        </div>}
      </div>
    </div>}
  </div>;
}
