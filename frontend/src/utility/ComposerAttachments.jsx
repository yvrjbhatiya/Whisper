import { useCallback, useEffect, useRef, useState } from "react";
import { Capacitor, registerPlugin } from "@capacitor/core";
import { FiImage } from "react-icons/fi";
import { MdAudioFile, MdDescription, MdGifBox, MdInsertEmoticon, MdPhotoCamera, MdPhotoLibrary, MdStickyNote2, MdVideocam } from "react-icons/md";

const actions = [
  ["Gallery", MdPhotoLibrary, "#1689f8"],
  ["Camera", MdPhotoCamera, "#ff4081"],
  ["Video", MdVideocam, "#15b794"],
  ["Audio", MdAudioFile, "#0ba6e8"],
  ["Document", MdDescription, "#9276ff"],
  ["GIF", MdGifBox, "#efa939"],
  ["Stickers", MdStickyNote2, "#12b4a3"],
  ["Emoji", MdInsertEmoticon, "#fa507e"],
];

function PhotoStrip({ photos, selectPhoto }) {
  const grid = useRef(null);
  useEffect(() => {
    let stopped = false;
    const canvases = grid.current.querySelectorAll("canvas");
    async function draw() {
      for (const [index, file] of photos.entries()) {
        if (stopped) break;
        let bitmap;
        try {
          bitmap = await createImageBitmap(file, { resizeWidth: 200, resizeQuality: "low" });
          if (stopped) break;
          const { width, height } = bitmap;
          const size = Math.min(width, height);
          canvases[index].getContext("2d").drawImage(bitmap, (width - size) / 2, (height - size) / 2, size, size, 0, 0, 200, 200);
        } catch {
          canvases[index].hidden = true;
        } finally {
          bitmap?.close();
        }
      }
    }
    draw();
    return () => { stopped = true; };
  }, [photos]);

  return <div ref={grid} className="grid grid-cols-4 gap-0.5 sm:grid-cols-8">
    {photos.map((file, index) => (
      <button type="button" key={index} aria-label={`Select recent photo ${file.name}`} onClick={() => selectPhoto(file)}
        className="relative grid aspect-square place-items-center overflow-hidden bg-fog-100 text-ink-500 dark:bg-white/5 dark:text-neutral-300">
        <FiImage size={20} />
        <canvas width="200" height="200" className="absolute inset-0 h-full w-full" />
      </button>
    ))}
  </div>;
}

const device = registerPlugin("RecentPhotos");

function Thumbnail({ photo, busy, onPick }) {
  const ref = useRef(null);
  const [src,setSrc] = useState("");
  useEffect(() => {
    let alive = true;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting || !alive) return;
      observer.disconnect();
      device.thumbnail({id:photo.id}).then(({data}) => {
        if (alive) setSrc("data:image/jpeg;base64," + data);
      }).catch(() => { if (alive) setSrc(null); });
    }, {rootMargin:"100px"});
    observer.observe(ref.current);
    return () => { alive = false; observer.disconnect(); };
  },[photo.id]);
  if (src === null) return null;
  return <button ref={ref} type="button" disabled={!src || busy} aria-busy={busy}
    aria-label={`Select recent photo ${photo.name}`} onClick={() => onPick(photo)}
    className="relative aspect-square overflow-hidden bg-fog-100 dark:bg-white/5">
    {src && <img src={src} alt="" decoding="async" className="absolute inset-0 h-full w-full object-cover" />}
    {busy && <span className="absolute inset-0 grid place-items-center bg-black/25">
      <span className="h-5 w-5 rounded-full border-2 border-white border-t-transparent motion-safe:animate-spin"/>
    </span>}
  </button>;
}

function DevicePhotos({ selectPhoto }) {
  const [library,setLibrary] = useState(null);
  const [error,setError] = useState("");
  const [requesting,setRequesting] = useState(false);
  const [selected,setSelected] = useState("");
  const read = useRef(null);
  const revision = useRef(0);
  const asking = useRef(false);
  const mounted = useRef(false);
  const refresh = useCallback(async () => {
    const current = Symbol();
    revision.current = current;
    read.current?.abort();
    read.current = null;
    setSelected("");
    setLibrary(null);
    if (document.hidden || asking.current) return;
    try {
      const next = await device.list();
      if (current === revision.current) setLibrary(next);
    } catch {
      if (current === revision.current) setLibrary({access:"error",photos:[]});
    }
  },[]);
  useEffect(() => {
    mounted.current = true;
    refresh();
    document.addEventListener("visibilitychange",refresh);
    return () => {
      mounted.current = false;
      revision.current = null;
      document.removeEventListener("visibilitychange",refresh);
      read.current?.abort();
    };
  },[refresh]);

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
        await refresh();
      }
    }
  };
  const pick = async photo => {
    if (read.current || asking.current || !/^\d+$/.test(photo.id)) return;
    const controller = new AbortController();
    read.current = controller;
    setSelected(photo.id);
    setError("");
    try {
      const url = Capacitor.convertFileSrc("content://media/external/images/media/" + photo.id);
      if (!url.startsWith(location.origin + "/_capacitor_content_/media/external/images/media/"))
        throw new Error();
      const response = await fetch(url, {cache:"no-store",signal:controller.signal});
      if (!response.ok) throw new Error();
      const blob = await response.blob();
      if (!blob.size || blob.size !== photo.size) throw new Error();
      if (!controller.signal.aborted && !document.hidden)
        selectPhoto(new File([blob], photo.name || "photo", {type:photo.type}));
    } catch {
      if (!controller.signal.aborted) setError("Couldn’t open that photo. Choose another or use Gallery.");
    } finally {
      if (read.current === controller) { read.current = null; setSelected(""); }
    }
  };
  return <div className="mx-auto max-w-[640px] text-center text-sm text-ink-500 dark:text-neutral-400">
    {error && <p className="px-3 py-1" role="status">{error}</p>}
    {library?.photos.length > 0 && <div className="grid grid-cols-4 gap-0.5" aria-label="Recent photos">
      {library.photos.map(photo => <Thumbnail key={photo.id} photo={photo} busy={selected === photo.id} onPick={pick}/>)}
    </div>}
    {library?.access === "error" && <button type="button" className="min-h-11" onClick={refresh}>Retry recent photos</button>}
    {library?.access === "full" && !library.photos.length && <p>No recent photos. Use Gallery to select a file.</p>}
    {(library?.access === "none" || library?.access === "selected") && <button type="button" disabled={requesting} onClick={allow}
      className="mx-auto flex min-h-11 items-center gap-2 rounded-full px-4 font-medium text-iris-600 dark:text-iris-300">
      <FiImage size={18}/>{library.access === "selected" ? "Choose more photos" : "Show recent photos"}
    </button>}
  </div>;
}

export default function Attachments({ choose, photos, selectPhoto, surface, account, room }) {
  const nativePhotos = Capacitor.getPlatform() === "android" && Capacitor.isPluginAvailable("RecentPhotos");
  const select = (name) => {
    if (name === "Stickers" || name === "Emoji") surface.openPanel("emoji", name === "Emoji" ? 0 : 2);
    else choose(name);
  };
  return <div className="scrollbar-hidden h-full overflow-y-auto overscroll-contain">
    <div className="composer-actions mx-auto grid w-full max-w-[640px] grid-cols-4">
      {actions.map(([name, Icon, color]) => (
        <button key={name} type="button" onClick={() => select(name)} className="flex min-w-0 flex-col items-center gap-1.5 rounded-2xl text-ink-600 transition hover:bg-fog-100 dark:text-neutral-300 dark:hover:bg-white/5">
          <span style={{ color }} className="grid place-items-center rounded-full border border-fog-200 dark:border-white/15">
            <Icon size={23} />
          </span>
          {name}
        </button>
      ))}
    </div>
    {nativePhotos ? surface.mode === "attachments" && <DevicePhotos key={account + ":" + room} selectPhoto={selectPhoto}/> :
      photos.length > 0 && <PhotoStrip photos={photos} selectPhoto={selectPhoto} />}
  </div>;
}
