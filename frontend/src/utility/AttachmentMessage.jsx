import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence } from "framer-motion";
import MotionPanel from "./MotionPanel";
import { FiCopy, FiDownload, FiFileText, FiFilm, FiHeadphones, FiPlay, FiShare2, FiTrash2, FiX } from "react-icons/fi";
import { API_URL } from "../lib/config";
import { Capacitor, registerPlugin } from "@capacitor/core";
import { notify } from "../lib/notify";
import { attachmentLease, cacheAttachment, downloadAttachment, loadCachedAttachment, removeCachedAttachment } from "../lib/attachmentCache";
import { authenticatedFetch } from "../lib/api";
import { useConfirm } from "../lib/confirmation";
import ZoomableImage, { PreviewVideo } from "./ZoomableImage";
import { animateInteraction, motionTiming } from "../lib/motion";
import { formatMediaDuration } from "../lib/messageLayout";

const SaveImage = registerPlugin("SaveImage");
const FileOpen = registerPlugin("FileOpen");

function AttachmentMessage({ attachment, token, accountId, mine, onForward, onCopy, onDelete, onRequestDelete, imageOverlay = null, specialRound = false, compact = false, timeline = false }) {
  const confirm = useConfirm();
  const [url, setUrl] = useState("");
  const [failed, setFailed] = useState(false);
  const previewOrigin = useRef(null);
  const [preview, setPreview] = useState(false);
  const [previewUrl, setPreviewUrl] = useState("");
  const [previewError, setPreviewError] = useState(false);
  const image = attachment.mimeType?.startsWith("image/");
  const video = attachment.mimeType?.startsWith("video/");
  const smallPreview = !timeline && ["image/jpeg", "image/png", "image/webp"].includes(attachment.mimeType);
  const [requestedId, setRequestedId] = useState(null);
  const [visible, setVisible] = useState(false);
  const [videoUrl, setVideoUrl] = useState("");
  const [cachedPoster, setCachedPoster] = useState(null);
  const poster = cachedPoster?.id === attachment.id && cachedPoster.accountId === accountId ? cachedPoster.url : "";
  const [aspect, setAspect] = useState(null);
  const dimensions = attachment.width > 0 && attachment.height > 0 ? attachment : aspect?.id === attachment.id ? aspect : attachment;
  const ratio = dimensions.width > 0 && dimensions.height > 0 ? dimensions.width / dimensions.height : 0;
  const frameStyle = timeline && {
    width: ratio ? Math.max(112, Math.min(dimensions.width, 320, 340 * ratio)) : 300,
    aspectRatio: ratio || (video ? "16 / 9" : "4 / 3"),
  };
  const rememberSize = (width, height) => {
    if (timeline && !(attachment.width > 0 && attachment.height > 0) && width > 0 && height > 0 && (dimensions.width !== width || dimensions.height !== height)) setAspect({ id: attachment.id, width, height });
  };
  const automatic = mine || attachment.mimeType === "image/gif";
  const overlay = imageOverlay && <span className="message-visual-overlay">{imageOverlay}</span>;
  const readingPoster = video || (timeline && !image);
  const placeholder = useRef(null);
  const requested = image && (requestedId === String(attachment.id) || (visible && (automatic || smallPreview)));
  const [loading, setLoading] = useState(false);
  const [percent, setPercent] = useState(null);
  const completed = useRef(null);
  const wasLoading = useRef(false);
  useEffect(() => {
    if (wasLoading.current && !loading && !failed && percent === 100)
      animateInteraction(completed.current, [{ opacity: .72 }, { opacity: 1 }], motionTiming.icon);
    wasLoading.current = loading;
  }, [loading, failed, percent]);
  const [attempt, setAttempt] = useState(0);
  const tokenRef = useRef(token);
  tokenRef.current = token;
  const getFile = useCallback((thumbnail, progress) => downloadAttachment(accountId,
    thumbnail ? `${attachment.id}:preview` : attachment.id,
    (signal) => authenticatedFetch(`${API_URL}/api/messages/attachment/${attachment.id}${thumbnail ? "?preview=1" : ""}`, { signal, token: tokenRef.current }),
    progress), [accountId, attachment.id]);
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);

  const loadOriginal = async () => {
    setLoading(true);
    setPercent(null);
    try {
      return await getFile(false, (received, total) => {
        if (live.current && total) setPercent(Math.round(received * 100 / total));
      });
    } finally { if (live.current) setLoading(false); }
  };

  useEffect(() => {
    if (!preview) return undefined;
    const close = () => setPreview(false);
    const onKey = (event) => { if (event.key === "Escape") close(); };
    window.__whisperCloseImagePreview = close;
    window.addEventListener("keydown", onKey);
    return () => { if (window.__whisperCloseImagePreview === close) delete window.__whisperCloseImagePreview; window.removeEventListener("keydown", onKey); };
  }, [preview]);

  const saveFile = async (event) => {
    event?.stopPropagation();
    try {
      const blob = await loadOriginal();
      if (!live.current) return;
      if (Capacitor.getPlatform() !== "android") {
        const link = document.createElement("a");
        link.href = URL.createObjectURL(blob);
        link.download = attachment.name;
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
        return;
      }
      const dataUrl = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(blob); });
      const result = await SaveImage.save({ name: attachment.name, mimeType: attachment.mimeType, data: String(dataUrl).split(",")[1] });
      if (!result?.cancelled) notify.success(image ? "Image saved." : "File saved.");
    } catch { notify.error("Couldn't save the file. Please try again."); }
  };

  const openFile = async (event) => {
    event.stopPropagation();
    const tab = Capacitor.getPlatform() !== "android" && !video ? window.open("about:blank", "_blank") : null;
    if (tab) tab.opener = null;
    try {
      const blob = await loadOriginal();
      if (!live.current) { tab?.close(); return; }
      if (video) {
        setVideoUrl(URL.createObjectURL(blob));
        if (timeline && !document.hidden) setPreview(true);
        return;
      }
      if (Capacitor.getPlatform() === "android") {
        const dataUrl = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = reject;
          reader.readAsDataURL(blob);
        });
        await FileOpen.open({ name: attachment.name, mimeType: attachment.mimeType, data: String(dataUrl).split(",")[1] });
      } else if (tab) {
        const original = URL.createObjectURL(blob);
        tab.location.replace(original);
        setTimeout(() => URL.revokeObjectURL(original), 30000);
      } else notify.error("Allow pop-ups to open this file.");
    } catch (error) { tab?.close(); notify.error(error?.message || "Couldn't open this file."); }
  };

  useEffect(() => {
    setUrl("");
    setVideoUrl("");
    setFailed(false);
  }, [attachment.id, mine, image]);

  useEffect(() => () => { if (videoUrl) URL.revokeObjectURL(videoUrl); }, [videoUrl]);

  useEffect(() => {
    if (!readingPoster) return undefined;
    let active = true;
    let posterUrl;
    loadCachedAttachment(accountId, `${attachment.id}:preview`).then((blob) => {
      if (!active || !blob?.type.startsWith("image/")) return;
      posterUrl = URL.createObjectURL(blob);
      setCachedPoster({ id: attachment.id, accountId, url: posterUrl });
    }).catch(() => {});
    return () => { active = false; if (posterUrl) URL.revokeObjectURL(posterUrl); };
  }, [accountId, attachment.id, readingPoster]);

  const saveVideoPoster = ({ currentTarget }) => {
    if (poster || !currentTarget.videoWidth || !currentTarget.videoHeight) return;
    const lease = attachmentLease(accountId);
    const scale = Math.min(1, 320 / Math.max(currentTarget.videoWidth, currentTarget.videoHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(currentTarget.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(currentTarget.videoHeight * scale));
    const context = canvas.getContext("2d");
    if (!context) return;
    context.drawImage(currentTarget, 0, 0, canvas.width, canvas.height);
    canvas.toBlob((blob) => {
      if (blob) void cacheAttachment(accountId, `${attachment.id}:preview`, blob, lease);
    }, "image/webp", 0.75);
  };

  useEffect(() => {
    if (!image || visible || !placeholder.current) return undefined;
    if (typeof IntersectionObserver === "undefined") { setVisible(true); return undefined; }
    const observer = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) setVisible(true); });
    observer.observe(placeholder.current);
    return () => observer.disconnect();
  }, [image, visible]);

  useEffect(() => {
    if (!visible || requested || !image) return undefined;
    let active = true;
    loadCachedAttachment(accountId, attachment.id).then((blob) => {
      if (active && blob) setRequestedId(String(attachment.id));
    });
    return () => { active = false; };
  }, [accountId, attachment.id, image, requested, visible]);

  useEffect(() => {
    if (!requested) return undefined;
    let objectUrl = "";
    let cancelled = false;
    setLoading(true);
    setFailed(false);
    setPercent(null);
    const report = (received, total) => {
      if (!cancelled && total) setPercent(Math.round(received * 100 / total));
    };
    getFile(smallPreview, report)
      .catch(async (error) => {
        if ([403, 404].includes(error.status)) void removeCachedAttachment(accountId, attachment.id).catch(() => {});
        if ([401, 403, 404].includes(error.status)) throw error;
        const original = smallPreview && await loadCachedAttachment(accountId, attachment.id);
        if (original) return original;
        if (smallPreview && !cancelled && error.status === 422) return getFile(false, report);
        throw error;
      })
      .then((blob) => {
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch(() => { if (!cancelled) setFailed(true); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [accountId, attachment.id, getFile, smallPreview, requested, attempt]);

  useEffect(() => {
    if (!preview || !smallPreview) return undefined;
    let current = true;
    let original = "";
    setPreviewError(false);
    getFile(false).then(async (blob) => {
      if (!current) return;
      original = URL.createObjectURL(blob);
      const full = new Image();
      full.src = original;
      await full.decode();
      if (current) setPreviewUrl(original);
    }).catch(() => { if (current) setPreviewError(true); });
    return () => { current = false; if (original) URL.revokeObjectURL(original); setPreviewUrl(""); };
  }, [preview, smallPreview, getFile]);

  if (timeline && image && automatic && !url && !failed) return <div ref={placeholder} className="message-visual" style={frameStyle}>{overlay}</div>;
  if (image && !url) return <button ref={placeholder} type="button" data-reply-swipe="true" onClick={(event) => { event.stopPropagation(); if (loading) return; if (!requested) setRequestedId(String(attachment.id)); else setAttempt((value) => value + 1); }} disabled={loading} aria-label={loading ? "Downloading image" : failed ? "Retry image download" : "Download image"} style={frameStyle || undefined} className={`relative grid max-w-full place-items-center overflow-hidden bg-gradient-to-br from-iris-300/60 via-fog-300 to-iris-600/50 text-white disabled:cursor-wait ${timeline ? "message-visual" : compact ? "h-24 w-full rounded-md sm:h-28" : `h-[min(340px,60vh)] w-[min(300px,85vw)] ${specialRound ? "rounded-lg" : "rounded-md"}`}`}>
    <span className={`grid ${compact ? "h-8 w-8" : "h-12 w-12"} place-items-center rounded-full bg-black/45 ${loading && percent == null ? "animate-spin border-2 border-white/30 border-t-white" : ""}`}>{loading ? percent != null && <span className="motion-tab text-xs tabular-nums">{percent}%</span> : <FiDownload size={compact ? 16 : 21} />}</span>
    {overlay}
  </button>;
  if (image) return <>
    <div ref={completed} className={timeline ? "message-visual" : `relative w-fit max-w-full overflow-hidden ${specialRound ? "rounded-xl" : "rounded-md"}`} style={frameStyle || { maxWidth: "min(100%, 300px)" }}>
      <button type="button" data-reply-swipe="true" aria-label="Open image preview" className={timeline ? "absolute inset-0 block w-full" : `block max-w-full overflow-hidden ${specialRound ? "rounded-xl" : "rounded-md"}`} onClick={(event) => { event.stopPropagation(); previewOrigin.current = event.currentTarget;
        setPreview(true); }}>
        <img src={url} alt={attachment.name} loading="lazy" decoding="async" onLoad={({ currentTarget }) => rememberSize(currentTarget.naturalWidth, currentTarget.naturalHeight)} className={timeline ? "block h-full w-full object-contain" : compact ? "h-24 w-full object-cover sm:h-28" : "block h-auto max-h-[340px] max-w-full w-auto object-contain"} />
      </button>
      {overlay}
    </div>
    <AnimatePresence>{preview && <MotionPanel portal duration={.26} fromScale={1} role="dialog" aria-modal="true" aria-label="Image preview" className="fixed inset-0 z-[90] flex flex-col bg-black/95 text-white" onPointerDown={(event) => event.stopPropagation()} onContextMenu={(event) => event.stopPropagation()} onClick={(event) => event.stopPropagation()}>
      <header className="flex items-center gap-2 px-4 pt-[calc(var(--safe-top)+0.75rem)] pb-3"><button type="button" aria-label="Close image" onClick={() => setPreview(false)} className="grid h-11 w-11 place-items-center rounded-full hover:bg-white/10"><FiX size={21} /></button><span className="min-w-0 flex-1 truncate text-sm font-semibold">{attachment.name}</span>{onCopy && <button type="button" onClick={() => { onCopy(); setPreview(false); }} aria-label="Copy image" title="Copy image" className="grid h-11 w-11 shrink-0 place-items-center rounded-full hover:bg-white/10"><FiCopy size={20} /></button>}<button type="button" onClick={saveFile} aria-label="Save image" title="Save image" className="grid h-11 w-11 place-items-center rounded-full hover:bg-white/10"><FiDownload size={20} /></button><button type="button" aria-label="Forward image" title="Forward image" onClick={() => { setPreview(false); onForward?.(); }} className="grid h-11 w-11 place-items-center rounded-full hover:bg-white/10"><FiShare2 size={20} /></button><button type="button" aria-label="Delete image" title="Delete image" onClick={async () => { if (onRequestDelete) { setPreview(false); onRequestDelete(); } else if (await confirm({ title: "Remove image?", description: "Remove this image for you? Others keep their copy.", confirmLabel: "Remove image" })) { setPreview(false); onDelete?.(); } }} className="grid h-11 w-11 place-items-center rounded-full hover:bg-white/10"><FiTrash2 size={20} /></button></header>
      {smallPreview && !previewUrl && <p role="status" className="pointer-events-none absolute inset-x-0 top-[calc(var(--safe-top)+3.5rem)] z-10 text-center text-sm">{previewError ? "Original unavailable. Close and reopen to retry." : "Loading original…"}</p>}
      <ZoomableImage src={previewUrl || url} thumbnail={previewOrigin.current} alt={attachment.name} onDismiss={() => setPreview(false)} />
    </MotionPanel>}</AnimatePresence>
  </>;
  if (timeline && video) return (
    <div ref={previewOrigin} className="message-visual" style={frameStyle}>
      <AnimatePresence>{preview && videoUrl && <MotionPanel portal duration={motionTiming.media / 1000}
        role="dialog" aria-modal="true" aria-label="Video preview" fromScale={1}
        className="fixed inset-0 z-[90] grid place-items-center bg-black/95 text-white"
        onPointerDown={event => event.stopPropagation()} onClick={event => event.stopPropagation()}>
        <button type="button" className="absolute right-3 top-[calc(var(--safe-top)+1rem)] z-10 p-3"
          aria-label="Close video preview" onClick={() => setPreview(false)}><FiX size={22}/></button>
        <PreviewVideo src={videoUrl} thumbnail={previewOrigin.current} poster={poster || undefined}
          className="max-h-[80vh] max-w-full" aria-label={attachment.name} onLoadedData={saveVideoPoster}
          onError={() => { setPreview(false); setVideoUrl(""); notify.error("This video could not play on this device."); }} />
      </MotionPanel>}</AnimatePresence>
      {videoUrl && !preview ? <video controls playsInline preload="metadata" src={videoUrl} poster={poster || undefined} aria-label={attachment.name} className="absolute inset-0 h-full w-full bg-black object-contain" onClick={(event) => event.stopPropagation()} onLoadedData={(event) => {
        rememberSize(event.currentTarget.videoWidth, event.currentTarget.videoHeight);
        saveVideoPoster(event);
      }} onError={() => { setVideoUrl(""); notify.error("This video could not play on this device."); }} /> : <>
        <button type="button" data-reply-swipe="true" onClick={openFile} disabled={loading} aria-label={`${loading ? "Loading" : "Play"} ${attachment.name}`} className="absolute inset-0 grid w-full place-items-center">
          {poster && <img src={poster} alt="" loading="lazy" decoding="async" onLoad={({ currentTarget }) => rememberSize(currentTarget.naturalWidth, currentTarget.naturalHeight)} className="absolute inset-0 h-full w-full object-contain" />}
          <span className="relative grid h-11 w-11 place-items-center rounded-full bg-black/60 text-white">
            {loading ? <span role="status" className="motion-tab text-xs tabular-nums">{percent == null ? "…" : `${percent}%`}</span> : <FiPlay size={19} />}
          </span>
        </button>
        <button type="button" onClick={saveFile} aria-label={`Download ${attachment.name}`} className="absolute right-2 top-2 grid h-9 w-9 place-items-center rounded-full bg-black/60 text-white"><FiDownload size={17} /></button>
        {Number.isFinite(attachment.duration) && attachment.duration > 0 && <span className="message-video-duration">{formatMediaDuration(attachment.duration)}</span>}
        {overlay}
      </>}
    </div>
  );

  const FileIcon = video ? FiFilm : attachment.mimeType?.startsWith("audio/") ? FiHeadphones : FiFileText;
  const extension = attachment.name?.match(/\.([a-z0-9]{1,8})$/i)?.[1].toUpperCase();
  const fileType = attachment.mimeType === "application/pdf" ? "PDF" : extension || attachment.mimeType?.split("/")[1]?.toUpperCase() || "File";
  return (
    <div className={timeline ? "message-file-card" : `w-full min-w-0 overflow-hidden rounded-md ${mine ? "bg-[#194979]" : "bg-fog-100 dark:bg-black/20"}`}>
      {timeline && poster && !video && <img src={poster} alt="" loading="lazy" decoding="async" className="block aspect-[2/1] w-full object-contain" />}
      <div className="flex w-full min-w-0 items-center">
        <button type="button" data-reply-swipe="true" onClick={openFile} disabled={loading} className="flex min-w-0 flex-1 items-center gap-2 px-2.5 py-2 text-left disabled:cursor-wait" aria-label={loading ? `Loading ${attachment.name}` : `Open ${attachment.name}`}>
          <span ref={completed} className="grid h-9 w-9 shrink-0 place-items-center overflow-hidden rounded-lg bg-black/10 dark:bg-white/10">
            {loading ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-current/30 border-t-current" /> : video && poster ? <img src={poster} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" /> : <FileIcon size={18} />}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium leading-snug" title={attachment.name}>{attachment.name}</span>
            <span className="relative mt-0.5 block truncate text-xs leading-snug opacity-75">
              {loading && percent != null && <span aria-hidden="true" className="transfer-progress" style={{ transform: `scaleX(${percent/100})` }}/>}
              {loading && percent != null ? `Downloading ${percent}%` : <>
                {Number.isFinite(attachment.pageCount) && attachment.pageCount > 0 && `${attachment.pageCount} ${attachment.pageCount === 1 ? "page" : "pages"} · `}
                {attachment.size ? `${attachment.size < 1048576 ? `${Math.max(1, Math.round(attachment.size / 1024))} KB` : `${(attachment.size / 1048576).toFixed(1)} MB`} · ` : ""}{fileType}
              </>}
            </span>
          </span>
        </button>
        {!mine && <button type="button" onPointerDown={(event) => event.stopPropagation()} onClick={saveFile} aria-label={`Download ${attachment.name}`} title="Download file" className="mr-1 grid h-9 w-9 shrink-0 place-items-center rounded-full hover:bg-black/10 dark:hover:bg-white/10"><FiDownload size={17} /></button>}
      </div>
      {videoUrl && <video controls playsInline preload="auto" src={videoUrl} className="w-full max-h-72" onLoadedData={saveVideoPoster}
        onError={() => { setVideoUrl(""); notify.error("This video could not play on this device."); }} />}
    </div>
  );
}

export default AttachmentMessage;
