import { useEffect, useRef, useState } from "react";
import useGifPlayback from "./useGifPlayback";
import { loadGif, requestGifs } from "../lib/giphy";
import darkLogo from "../assets/giphy-Dark.png";
import lightLogo from "../assets/giphy-Light.png";

const key = import.meta.env.VITE_GIPHY_KEY?.trim();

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

export function GifMessage({ row, timestamp, onPreview }) {
  const {element,blob,status} = useGifSource(row.text,true);
  const canvas = useRef(null);
  useGifPlayback(blob,canvas);
  return <div className="relative w-[var(--ui-media)] max-w-full overflow-hidden rounded-[var(--message-radius)]">
    <button ref={element} type="button" data-reply-swipe="true"
      style={{aspectRatio:row.gifRatio || 1, maxHeight:340}}
      className="relative grid min-h-20 w-full place-items-center text-sm font-semibold"
      aria-label="Open GIF preview" onClick={event => {
        if (blob) onPreview(blob,event.currentTarget);
      }}>
      <canvas ref={canvas} aria-label="GIF" width="240" height="180" className="absolute inset-0 h-full w-full object-contain"/>
      {status && status !== "loading" && <span className="absolute text-xs">{status}</span>}
    </button>
    {timestamp && <div className="message-visual-overlay items-end text-white">
      <span className="ml-auto flex shrink-0">{timestamp}</span>
    </div>}
  </div>;
}

const initial = { items: [], next: null, status: "loading" };

function GifGrid({ items, pending, choose }) {
  const grid = useRef(null);
  const pressStart = useRef(0);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(grid.current);
    return () => observer.disconnect();
  }, []);
  const columns = width >= 540 ? 4 : 3;
  const cell = (width + 4) / columns - 4;
  return <div ref={grid} className="picker-results grid auto-rows-[4px] gap-x-1 px-1"
    style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
    {items.map((item, index) => item ? <div key={item.url + index}
      className="relative mb-1 w-full overflow-hidden rounded-md bg-black/10"
      style={{ gridRowEnd: "span " + Math.max(12, Math.round(cell / item.ratio / 4) + 1) }}>
      <button type="button" aria-label={"Send GIF " + item.title} aria-busy={pending === index} disabled={pending === index}
        className="group absolute inset-0 grid h-full w-full select-none place-items-center"
        onPointerDown={event => { pressStart.current = event.timeStamp; }}
        onContextMenu={event => event.preventDefault()}
        onClick={event => {
          if (item.credit && event.detail && event.timeStamp - pressStart.current >= 400) return;
          choose(item, index);
        }}>
        <GifImage url={item.preview} alt={item.title} />
        {item.credit && <span className="pointer-events-none absolute inset-x-0 bottom-0 flex bg-gradient-to-t from-black/75 px-1 pb-1 pt-2 text-white opacity-0 group-active:delay-[400ms] group-active:opacity-100 group-focus-visible:opacity-100 transition-opacity">
          <CreatorCredit credit={item.credit}/>
        </span>}
      </button>
    </div> : <span key={index} style={{ gridRowEnd: "span 14" }}>GIF unavailable</span>)}
  </div>;
}

export function GiphyResults({ query, send, active }) {
  const [online, setOnline] = useState(navigator.onLine);
  const [result, setResult] = useState(initial);
  const [request, setRequest] = useState({ offset: 0 });
  const [pending, setPending] = useState(null);
  const sending = useRef(false);
  const enabled = Boolean(key && active && online);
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
