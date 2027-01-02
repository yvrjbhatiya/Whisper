import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Capacitor, registerPlugin } from "@capacitor/core";
import { useVirtualizer } from "@tanstack/react-virtual";
import { FiCheck, FiChevronDown, FiFolder, FiImage, FiX } from "react-icons/fi";
import { MdHd, MdVideocam } from "react-icons/md";

const device = registerPlugin("RecentPhotos");
const recent = { id: "recent", name: "Recents" };
const isVideo = photo => photo.type.startsWith("video/");

// Keep fast flings from filling the native thumbnail executor with obsolete work.
const waiting = new Set();
let pending = 0;
function drain() {
  while (pending < 3 && waiting.size) {
    const job = waiting.values().next().value;
    waiting.delete(job);
    pending++;
    job().finally(() => { pending--; drain(); });
  }
}

function Cover({ photo }) {
  const ref = useRef(null);
  const [src, setSrc] = useState("");
  const video = isVideo(photo);
  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const { data } = await device.thumbnail({ id: photo.id, video });
        if (alive) setSrc("data:image/jpeg;base64," + data);
      } catch { /* Keep the placeholder and allow selection if preview fails. */ }
    };
    const observer = new IntersectionObserver(([entry]) => {
      if (!alive || !entry.isIntersecting) return;
      observer.disconnect();
      waiting.add(load);
      drain();
    }, { rootMargin: "120px" });
    observer.observe(ref.current);
    return () => { alive = false; waiting.delete(load); observer.disconnect(); };
  }, [photo.id, video]);
  return <span ref={ref} className="absolute inset-0 grid place-items-center bg-fog-100 dark:bg-white/5">
    {src ? <img src={src} alt="" decoding="async" className="absolute inset-0 h-full w-full object-cover" /> : <FiImage size={18}/>}
  </span>;
}

function Tile({ photo, selected, pick }) {
  const video = isVideo(photo);
  const seconds = Math.floor((photo.duration || 0) / 1000);
  const busy = selected === photo.id;
  return <button type="button" disabled={busy} aria-busy={busy}
    aria-label={`Select recent ${video ? "video" : "photo"} ${photo.name}`} onClick={() => pick(photo)}
    className="relative aspect-square min-w-0 overflow-hidden">
    <Cover photo={photo}/>
    {video && <span className="absolute inset-x-0 bottom-0 flex items-center gap-1 bg-gradient-to-t from-black/70 p-1 pt-3 text-xs text-white">
      <MdVideocam size={16}/>{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2,"0")}
    </span>}
    {busy && <span className="absolute inset-0 grid place-items-center bg-black/25">
      <span className="h-5 w-5 rounded-full border-2 border-white border-t-transparent motion-safe:animate-spin"/>
    </span>}
  </button>;
}

function MediaGrid({ library, loadMore, selected, pick }) {
  const viewport = useRef(null);
  const [pitch, setPitch] = useState(96);
  const { photos, next, failed } = library;
  const count = Math.ceil(photos.length / 4);
  const grid = useVirtualizer({
    count, getScrollElement: () => viewport.current, estimateSize: () => pitch, overscan: 2,
  });
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width) setPitch((entry.contentRect.width + 2) / 4);
    });
    observer.observe(viewport.current);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => { grid.measure(); }, [pitch, grid]);
  const rows = grid.getVirtualItems();
  const end = rows.at(-1)?.index;
  useEffect(() => {
    if (next && !failed && end >= count - 3) loadMore(next);
  }, [end, count, next, failed, loadMore]);
  return <div ref={viewport} aria-label="Device media" className="scrollbar-hidden min-h-0 flex-1 overflow-y-auto overscroll-contain pb-16">
    <div className="relative" style={{ height: grid.getTotalSize() }}>
      {rows.map(row => <div key={row.key} className="absolute inset-x-0 top-0 grid grid-cols-4 gap-0.5"
        style={{ transform: `translateY(${row.start}px)` }}>
        {photos.slice(row.index * 4, row.index * 4 + 4).map(photo =>
          <Tile key={photo.id} photo={photo} selected={selected} pick={pick}/>)}
      </div>)}
    </div>
    {failed && <button className="min-h-12" type="button" onClick={() => loadMore(next)}>Retry loading more</button>}
  </div>;
}

function AlbumMenu({ album, choose, close, browse }) {
  const [folders, setFolders] = useState(null);
  useEffect(() => {
    let alive = true;
    device.albums().then(({ albums }) => { if (alive) setFolders(albums); })
      .catch(() => { if (alive) setFolders([]); });
    return () => { alive = false; };
  }, []);
  return <div className="absolute inset-0 z-10 flex justify-center" onClick={event => {
    if (event.target === event.currentTarget) close();
  }}>
    <div role="group" aria-label="Device albums" className="scrollbar-hidden max-h-full w-64 max-w-[92%] self-start overflow-y-auto overscroll-contain rounded-b-2xl bg-white px-2 pb-2 shadow-xl dark:bg-coal-raised">
      {!folders && <p role="status" className="p-3">Loading albums…</p>}
      {folders?.length === 0 && <p className="p-3">No albums available</p>}
      {folders?.map(folder => <button type="button" key={folder.id} onClick={() => choose(folder)}
        aria-pressed={album.id === folder.id}
        className="flex min-h-14 w-full items-center gap-3 rounded-lg p-2 text-left active:bg-black/10">
        <span className="relative h-9 w-9 shrink-0 overflow-hidden rounded-md"><Cover photo={folder.cover}/></span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-base">{folder.name}</span>
          <span className="block text-xs text-ink-500 dark:text-neutral-400">{folder.count} {folder.count === 1 ? "item" : "items"}</span>
        </span>
        {album.id === folder.id && <FiCheck size={20} className="text-iris-600 dark:text-iris-300"/>}
      </button>)}
      <button type="button" onClick={browse} className="flex min-h-12 w-full items-center gap-3 px-2 text-base">
        <FiFolder className="w-9" size={20}/>See more
      </button>
    </div>
  </div>;
}

export default function DeviceGallery({ surface, selectPhoto, uploadLimit, browse, children }) {
  const { tall, resizePicker, pickerBack, close } = surface;
  const [album, setAlbum] = useState(recent);
  const [menu, setMenu] = useState(false);
  const [original, setOriginal] = useState(false);
  const [library, setLibrary] = useState(null);
  const [error, setError] = useState("");
  const [requesting, setRequesting] = useState(false);
  const [selected, setSelected] = useState("");
  const read = useRef(null);
  const page = useRef(null);
  const asking = useRef(false);
  const mounted = useRef(false);
  const touch = useRef(null);

  const load = useCallback(async (cursor = "") => {
    if (cursor && page.current) return;
    const token = {};
    page.current = token;
    if (!cursor) {
      read.current?.abort();
      read.current = null;
      setSelected("");
      setLibrary(null);
      setMenu(false);
    }
    if (document.hidden || asking.current) { page.current = null; return; }
    try {
      const result = await device.list({ album: album.id, cursor });
      if (page.current !== token) return;
      setLibrary(previous => {
        if (!cursor || result.access === "none" || previous?.access !== result.access) return result;
        return { ...result, photos: previous.photos.concat(result.photos),
          next: result.next === cursor || !result.photos.length ? "" : result.next };
      });
    } catch {
      if (page.current === token) setLibrary(previous => cursor
        ? { ...previous, failed: true } : { access: "error", photos: [] });
    } finally {
      if (page.current === token) page.current = null;
    }
  }, [album.id]);

  useLayoutEffect(() => {
    mounted.current = true;
    const refresh = () => { setError(""); load(); };
    refresh();
    document.addEventListener("visibilitychange", refresh);
    return () => {
      mounted.current = false;
      page.current = null;
      read.current?.abort();
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [load]);

  useLayoutEffect(() => {
    if (!tall) {
      setMenu(false);
      setOriginal(false);
      setAlbum(recent);
    } else if (menu) {
      pickerBack.current = () => { setMenu(false); return true; };
      return () => { pickerBack.current = null; };
    }
  }, [tall, menu, pickerBack]);

  const allow = async () => {
    if (asking.current) return;
    asking.current = true;
    setRequesting(true);
    setError("");
    try {
      const result = await device.allow();
      if (result.access === "none") setError("Photo access is off. Use Gallery or allow photos in Android settings.");
    } catch { setError("Use Gallery or allow photos in Android settings."); }
    finally {
      asking.current = false;
      if (mounted.current) {
        setRequesting(false);
        if (album.id === recent.id) load();
        else setAlbum(recent);
      }
    }
  };

  const pick = async photo => {
    if (read.current || asking.current || !/^\d+$/.test(photo.id)) return;
    if (photo.size >= uploadLimit && (original || photo.type !== "image/jpeg")) {
      setError(original && photo.type === "image/jpeg" ? "Turn off HD to compress this photo." : "Choose a file under 3 MB.");
      return;
    }
    const controller = new AbortController();
    read.current = controller;
    setSelected(photo.id);
    setError("");
    try {
      const path = "media/external/" + (isVideo(photo) ? "video" : "images") + "/media/" + photo.id;
      const url = Capacitor.convertFileSrc("content://" + path);
      if (url !== location.origin + "/_capacitor_content_/" + path) throw new Error();
      const response = await fetch(url, { cache: "no-store", signal: controller.signal });
      if (!response.ok) throw new Error();
      const blob = await response.blob();
      if (!blob.size || blob.size !== photo.size) throw new Error();
      if (!controller.signal.aborted && !document.hidden)
        selectPhoto(new File([blob], photo.name || "media", { type: photo.type }), original);
    } catch {
      if (!controller.signal.aborted) setError("Couldn’t open that file. Choose another or use Gallery.");
    } finally {
      if (read.current === controller) { read.current = null; setSelected(""); }
    }
  };

  const available = library?.access === "full" || library?.access === "selected";
  const status = <>
    {error && <p className="px-3 py-1" role="status">{error}</p>}
    {library?.access === "error" && <button type="button" className="min-h-11" onClick={() => load()}>Retry recent photos</button>}
    {available && !library.photos.length && <p>No media here. Try another album or use Gallery.</p>}
    {(library?.access === "none" || library?.access === "selected") && <button type="button" disabled={requesting} onClick={allow}
      className="mx-auto flex min-h-11 items-center gap-2 rounded-full px-4 font-medium text-iris-600 dark:text-iris-300">
      <FiImage size={18}/>{library.access === "selected" ? "Choose more photos" : "Show recent photos"}
    </button>}
  </>;

  if (!tall) return <div className="scrollbar-hidden h-full overflow-y-auto overscroll-contain text-center text-sm text-ink-500 dark:text-neutral-400"
    onTouchStart={event => { touch.current = event.touches.length === 1 ? event.touches[0].clientY : null; }}
    onTouchCancel={() => { touch.current = null; }}
    onTouchEnd={event => {
      if (available && touch.current !== null && touch.current - event.changedTouches[0].clientY > 42) resizePicker(true);
      touch.current = null;
    }}>
    {children(available ? () => resizePicker(true) : browse)}
    {status}
    {available && library.photos.length > 0 && <div className="mx-auto grid max-w-[640px] grid-cols-4 gap-0.5" aria-label="Recent photos">
      {library.photos.slice(0, 12).map(photo => <Tile key={photo.id} photo={photo} selected={selected} pick={pick}/>)}
    </div>}
  </div>;

  return <div className="mx-auto flex h-full max-w-[640px] flex-col text-center text-sm text-ink-900 dark:text-white">
    <div className="grid shrink-0 grid-cols-[3rem_minmax(0,1fr)_3rem] items-center">
      <button type="button" aria-label="Close gallery" className="grid h-12 place-items-center" onClick={close}><FiX size={22}/></button>
      <button type="button" aria-expanded={menu} disabled={!available} onClick={() => setMenu(!menu)}
        className="flex min-h-12 min-w-0 items-center justify-center gap-1 text-lg font-medium">
        <span className="truncate">{album.name}</span><FiChevronDown className="shrink-0" size={18}/>
      </button>
      <button type="button" aria-label="Keep original JPEG quality" aria-pressed={original}
        onClick={() => { setOriginal(!original); setError(""); setMenu(false); }}
        className="relative grid h-12 place-items-center aria-pressed:text-iris-600 dark:aria-pressed:text-iris-300"><MdHd size={24}/>{original && <FiCheck size={14} strokeWidth={3} className="absolute bottom-2 right-1.5"/>}</button>
    </div>
    <div className="relative flex min-h-0 flex-1 flex-col">
      {status}
      {available && <MediaGrid key={album.id} library={library} loadMore={load} selected={selected} pick={pick}/>}
      <button type="button" aria-label="Browse device files" onClick={browse}
        className="absolute bottom-3 right-3 grid h-12 w-12 place-items-center rounded-2xl bg-white shadow-lg dark:bg-coal-raised">
        <FiFolder size={21}/>
      </button>
      {menu && <AlbumMenu album={album} close={() => setMenu(false)} browse={browse}
        choose={folder => { setMenu(false); setAlbum(folder); }}/>}
    </div>
  </div>;
}
