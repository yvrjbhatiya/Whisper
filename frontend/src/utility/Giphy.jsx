import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import useGifPlayback from "./useGifPlayback";
import { creditFor, loadGif, requestGifs } from "../lib/giphy";
import darkLogo from "../assets/giphy-Dark.png";
import lightLogo from "../assets/giphy-Light.png";

const key = import.meta.env.VITE_GIPHY_KEY?.trim();
const eventName = "whisper:gif-privacy";
const memory = new Map();
const subscribe = callback => {
  window.addEventListener(eventName, callback);
  window.addEventListener("storage", callback);
  return () => {
    window.removeEventListener(eventName, callback);
    window.removeEventListener("storage", callback);
  };
};

function usePrivacy(account) {
  const id = "whisper:giphy:" + account;
  const mode = useSyncExternalStore(subscribe, () => {
    try { return localStorage.getItem(id) || memory.get(id) || "auto"; }
    catch { return memory.get(id) || "auto"; }
  });
  return [mode, value => {
    try { localStorage.setItem(id, value); }
    catch { memory.set(id, value); }
    window.dispatchEvent(new Event(eventName));
  }];
}

export function GifPrivacy({ account, compact = false }) {
  const [mode, save] = usePrivacy(account);
  if (compact && mode !== "off") return null;
  return <div className="space-y-2 px-2 py-1 text-sm text-ink-700 dark:text-neutral-200">
    <p>GIPHY receives your search words and IP address. Loading a GIF also shares your IP address with GIPHY.{mode === "off" && " Allowing GIPHY enables automatic loading in chats. You can turn it off in Settings → Storage → GIFs."}</p>
    {mode === "off" ? <button type="button" className="rounded-full bg-iris-500 px-4 py-2 font-semibold text-ink-950"
      onClick={() => save("auto")}>Allow GIPHY</button> : <>
      <label className="flex min-h-9 items-center justify-between gap-2">
        Load GIFs automatically in chats
        <input type="checkbox" className="h-5 w-5 accent-iris-600" checked={mode === "auto"}
          onChange={event => save(event.target.checked ? "auto" : "manual")} />
      </label>
      {!compact && <button type="button" className="font-semibold text-iris-600 dark:text-iris-300"
        onClick={() => save("off")}>Turn off GIPHY</button>}
    </>}
  </div>;
}

function useGifSource(url, chat = false) {
  const [blob,setBlob] = useState(null);
  const element = useRef(null);
  const [status, setStatus] = useState("loading");
  useEffect(() => {
    if (!url) return;
    const el = element.current;
    let controller, objectUrl, visible = false;
    const clear = () => {
      controller?.abort();
      controller = null;
      if (chat) setBlob(null);
      else el.removeAttribute("src");
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      objectUrl = null;
    };
    const sync = () => {
      if (!visible || document.hidden) return clear();
      if (controller) return;
      controller = new AbortController();
      const { signal } = controller;
      setStatus("loading");
      loadGif(url, signal).then(blob => {
        if (signal.aborted) return;
        if (chat) { setBlob(blob); setStatus(""); return; }
        objectUrl = URL.createObjectURL(blob);
        el.src = objectUrl;
      }).catch(error => {
        if (!signal.aborted) { controller = null; setStatus(error.message === "limit" ? "Rate limited" : "GIF unavailable"); }
      });
    };
    const observer = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; sync(); });
    const reconnect = () => {
      if (!controller) { clear(); sync(); }
    };
    observer.observe(el);
    document.addEventListener("visibilitychange", sync);
    window.addEventListener("online", reconnect);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", sync);
      window.removeEventListener("online", reconnect);
      clear();
    };
  }, [url,chat]);
  return {element,blob,status,setStatus};
}

function GifImage({url,alt}) {
  const {element,status,setStatus} = useGifSource(url);
  return <>
    <img ref={element} alt={alt} draggable="false" decoding="async" onLoad={() => setStatus("")}
      onError={() => setStatus("GIF unavailable")}
      className={"absolute inset-0 h-full w-full object-contain " + (status ? "opacity-0" : "")} />
    {status && status !== "loading" && <span className="text-xs">{status}</span>}
  </>;
}

function CreatorCredit({ credit }) {
  return credit ? <span title={credit} className="min-w-0 truncate text-[10px] font-normal leading-tight">{credit}</span> : null;
}

export function Attribution({ credit }) {
  return <span className="flex min-h-6 shrink-0 items-center justify-center gap-2 text-ink-700 dark:text-neutral-200">
    <img alt="Powered By GIPHY" src={lightLogo} className="w-24 max-w-full dark:hidden" />
    <img alt="Powered By GIPHY" src={darkLogo} className="hidden w-24 max-w-full dark:block" />
    <CreatorCredit credit={credit}/>
  </span>;
}

export function GifMessage({ row, account, timestamp, onPreview }) {
  const [mode] = usePrivacy(account);
  const [manual,setManual] = useState(false);
  const load = mode === "auto" || (manual && mode === "manual");
  const {element,blob,status} = useGifSource(load ? row.text : "",true);
  const canvas = useRef(null);
  useGifPlayback(blob,canvas);
  const credit = load && creditFor(row.giphyCredit);
  return <div className="relative w-[min(60vw,256px)] max-w-full overflow-hidden rounded-2xl">
    <button ref={element} type="button" data-reply-swipe="true"
      className="relative grid min-h-20 w-full place-items-center text-sm font-semibold"
      aria-label={load ? "Open GIF preview" : "Load GIF"} disabled={mode === "off"} onClick={event => {
        if (!load) setManual(true);
        else if (blob) onPreview(blob,event.currentTarget);
      }}>
      {load ? <><canvas ref={canvas} aria-label="GIF" width="240" height="180" className="block h-auto max-h-[340px] w-full object-contain"/>
        {status && status !== "loading" && <span className="absolute text-xs">{status}</span>}</> :
        mode === "off" ? "GIFs disabled in Storage" : "▶ GIF"}
    </button>
    {(credit || timestamp) && <div className="message-visual-overlay items-end gap-1 text-white">
      {credit && <CreatorCredit credit={credit} />}
      {timestamp && <span className="ml-auto flex shrink-0">{timestamp}</span>}
    </div>}
  </div>;
}

const initial = { items: [], next: null, status: "loading" };

function GifGrid({ items, pending, choose }) {
  const grid = useRef(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(grid.current);
    return () => observer.disconnect();
  }, []);
  const columns = width >= 540 ? 4 : 3;
  const cell = (width + 4) / columns - 4;
  return <div ref={grid} className="grid auto-rows-[4px] gap-x-1 px-1"
    style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
    {items.map((item, index) => item ? <div key={item.url + index}
      className="relative mb-1 w-full overflow-hidden rounded-md bg-black/10"
      style={{ gridRowEnd: "span " + Math.max(12, Math.round(cell / item.ratio / 4) + 1) }}>
      <button type="button" aria-label={"Send GIF " + item.title} aria-busy={pending === index} disabled={pending === index}
        className="absolute inset-0 grid h-full w-full place-items-center" onClick={() => choose(item, index)}>
        <GifImage url={item.preview} alt={item.title} />
      </button>
      {item.credit && <span className="pointer-events-none absolute inset-x-0 bottom-0 flex bg-gradient-to-t from-black/65 px-1 pb-1 pt-2 text-white">
        <CreatorCredit credit={item.credit}/>
      </span>}
    </div> : <span key={index} style={{ gridRowEnd: "span 14" }}>GIF unavailable</span>)}
  </div>;
}

export function GiphyResults({ account, query, send, active }) {
  const [mode] = usePrivacy(account);
  const [online, setOnline] = useState(navigator.onLine);
  const [result, setResult] = useState(initial);
  const [request, setRequest] = useState({ offset: 0 });
  const [pending, setPending] = useState(null);
  const sending = useRef(false);
  const enabled = Boolean(key && active && online && mode !== "off");
  useEffect(() => {
    const change = () => setOnline(navigator.onLine);
    window.addEventListener("online", change);
    window.addEventListener("offline", change);
    return () => {
      window.removeEventListener("online", change);
      window.removeEventListener("offline", change);
    };
  }, []);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const { signal } = controller;
    const run = () => {
      setResult(old => ({ ...old, status: "loading" }));
      requestGifs(key, query, request.offset, signal).then(({ items, next }) => {
        if (!signal.aborted) setResult(old => ({
          items: request.offset ? [...old.items.slice(0, request.offset), ...items] : items, next, status: "ready",
        }));
      }).catch(error => {
        if (!signal.aborted) setResult(old => ({ ...old, status: error.message === "limit" ? "limit" : "error" }));
      });
    };
    const timer = setTimeout(run, query && !request.offset ? 300 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [enabled, query, request]);
  async function choose(item, index) {
    if (sending.current) return;
    sending.current = true;
    setPending(index);
    try { await send(item); }
    finally { sending.current = false; setPending(null); }
  }
  const { items, status, next } = result;
  return <div className="flex min-h-0 flex-1 flex-col">
    {enabled && <div className="order-last"><Attribution /></div>}
    <div className="scrollbar-hidden min-h-0 flex-1 overflow-y-auto overscroll-y-contain text-center text-sm">
      {!key ? <p role="status" className="p-2">Online GIF search is not configured.</p> :
        !online ? <p role="status" className="p-2">Offline. Connect to browse GIPHY.</p> : <>
          <GifPrivacy account={account} compact />
          {enabled && <>
            <GifGrid items={items} pending={pending} choose={choose} />
            {status === "loading" ? <p role="status" className="p-3">Loading GIFs…</p> :
              status !== "ready" ? <div role="status" className="p-3">
                {status === "limit" ? "GIPHY rate limit reached. Try again later." : "Couldn’t load GIFs."}
                <button type="button" className="ml-2 font-semibold" onClick={() => setRequest({ ...request })}>Retry</button>
              </div> : !items.length ? <p role="status" className="p-3">No GIFs found.</p> :
                next !== null && <button type="button" className="min-h-11 px-4 font-semibold" onClick={() => setRequest({ offset: next })}>Load more</button>}
          </>}
        </>}
    </div>
  </div>;
}
