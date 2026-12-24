import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { FiCopy, FiDownload, FiFileText, FiShare2, FiTrash2, FiX } from "react-icons/fi";
import { API_URL } from "../lib/config";
import { Capacitor, registerPlugin } from "@capacitor/core";
import { notify } from "../lib/notify";
import { cacheAttachment, cachedAttachment, loadCachedAttachment } from "../lib/attachmentCache";
import { authenticatedFetch } from "../lib/api";
import { useConfirm } from "../lib/confirmation";

const SaveImage = registerPlugin("SaveImage");

function AttachmentMessage({ attachment, token, accountId, mine, onForward, onCopy, onDelete, onRequestDelete, compact = false }) {
  const confirm = useConfirm();
  const [url, setUrl] = useState("");
  const [failed, setFailed] = useState(false);
  const [preview, setPreview] = useState(false);
  const image = attachment.mimeType?.startsWith("image/");
  const [requestedId, setRequestedId] = useState(null);
  const [checkedKey, setCheckedKey] = useState("");
  const cacheKey = JSON.stringify([accountId, attachment.id]);
  const checked = checkedKey === cacheKey;
  const requested = checked && (mine || !image || requestedId === String(attachment.id) || Boolean(cachedAttachment(accountId, attachment.id)));
  const [loading, setLoading] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!preview) return undefined;
    const close = () => setPreview(false);
    const onKey = (event) => { if (event.key === "Escape") close(); };
    window.__whisperCloseImagePreview = close;
    window.addEventListener("keydown", onKey);
    return () => { if (window.__whisperCloseImagePreview === close) delete window.__whisperCloseImagePreview; window.removeEventListener("keydown", onKey); };
  }, [preview]);

  const saveImage = async () => {
    try {
      if (Capacitor.getPlatform() !== "android") {
        const link = document.createElement("a"); link.href = url; link.download = attachment.name; link.click(); return;
      }
      const blob = await (await fetch(url)).blob();
      const dataUrl = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(blob); });
      const result = await SaveImage.save({ name: attachment.name, mimeType: attachment.mimeType, data: String(dataUrl).split(",")[1] });
      if (!result?.cancelled) notify.success("Image saved.");
    } catch { notify.error("Couldn't save the image. Please try again."); }
  };

  useEffect(() => {
    setUrl("");
    setFailed(false);
  }, [attachment.id, mine, image]);

  useEffect(() => {
    let active = true;
    loadCachedAttachment(accountId, attachment.id).then(() => { if (active) setCheckedKey(cacheKey); });
    return () => { active = false; };
  }, [accountId, attachment.id, cacheKey]);

  useEffect(() => {
    if (!requested) return undefined;
    let objectUrl = "";
    let cancelled = false;
    const controller = new AbortController();
    setLoading(true);
    setFailed(false);
    const cached = cachedAttachment(accountId, attachment.id);
    const download = cached ? Promise.resolve(cached) : authenticatedFetch(`${API_URL}/api/messages/attachment/${attachment.id}`, { signal: controller.signal, token })
      .then((response) => {
        if (!response.ok) throw new Error("download failed");
        return response.blob();
      });
    download
      .then(async (blob) => {
        if (cancelled) return;
        if (!cached && !(await cacheAttachment(accountId, attachment.id, blob)) && !cancelled) notify.error("Couldn't save the file. Check device storage.");
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch(() => { if (!cancelled) setFailed(true); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [attachment.id, token, accountId, requested, attempt]);

  if (image && !url) return <button type="button" onClick={(event) => { event.stopPropagation(); if (loading) return; if (!requested) setRequestedId(String(attachment.id)); else setAttempt((value) => value + 1); }} disabled={loading || !checked} aria-label={loading ? "Downloading image" : failed ? "Retry image download" : "Download image"} className={`relative grid ${compact ? "h-24 w-full sm:h-28" : "h-44 w-56"} max-w-full place-items-center overflow-hidden rounded-xl bg-gradient-to-br from-iris-300/60 via-fog-300 to-iris-600/50 text-white disabled:cursor-wait`}>
    <span aria-hidden="true" className="absolute inset-4 rounded-full bg-white/20 blur-2xl" />
    <span className="relative flex flex-col items-center gap-1"><span className={`grid ${compact ? "h-8 w-8" : "h-12 w-12"} place-items-center rounded-full bg-black/45 ${loading ? "border-2 border-white/30 border-t-white animate-spin" : ""}`}>{!loading && <FiDownload size={compact ? 16 : 21} />}</span><span className="rounded-full bg-black/45 px-2 py-1 text-xs font-semibold">{loading ? "Downloading…" : failed ? "Tap to retry" : "Download image"}</span></span>
  </button>;
  if (failed) return <button type="button" onClick={(event) => { event.stopPropagation(); setAttempt((value) => value + 1); }} className="text-sm underline">File unavailable · tap to retry</button>;
  if (!url) return <span role="status" className="inline-flex items-center gap-2 text-sm opacity-80"><span className="h-5 w-5 animate-spin rounded-full border-2 border-current border-t-transparent" />Loading file…</span>;
  if (image) return <>
    <button type="button" aria-label="Open image preview" className={compact ? "block w-full" : ""} onClick={(event) => { event.stopPropagation(); setPreview(true); }}><img src={url} alt={attachment.name} className={compact ? "h-24 w-full rounded-lg object-cover sm:h-28" : "max-h-64 max-w-full rounded-lg object-contain"} /></button>
    {preview && createPortal(<div role="dialog" aria-modal="true" aria-label="Image preview" className="fixed inset-0 z-[90] flex flex-col bg-black/95 text-white" onClick={(event) => event.stopPropagation()}>
      <header className="flex items-center gap-2 px-4 pt-[calc(var(--safe-top)+0.75rem)] pb-3"><button type="button" aria-label="Close image" onClick={() => setPreview(false)} className="grid h-11 w-11 place-items-center rounded-full hover:bg-white/10"><FiX size={21} /></button><span className="min-w-0 flex-1 truncate text-sm font-semibold">{attachment.name}</span>{onCopy && <button type="button" onClick={() => { onCopy(); setPreview(false); }} aria-label="Copy image" title="Copy image" className="grid h-11 w-11 shrink-0 place-items-center rounded-full hover:bg-white/10"><FiCopy size={20} /></button>}<button type="button" onClick={saveImage} aria-label="Save image" title="Save image" className="grid h-11 w-11 place-items-center rounded-full hover:bg-white/10"><FiDownload size={20} /></button><button type="button" aria-label="Forward image" title="Forward image" onClick={() => { setPreview(false); onForward?.(); }} className="grid h-11 w-11 place-items-center rounded-full hover:bg-white/10"><FiShare2 size={20} /></button><button type="button" aria-label="Delete image" title="Delete image" onClick={async () => { if (onRequestDelete) { setPreview(false); onRequestDelete(); } else if (await confirm({ title: "Remove image?", description: "Remove this image for you? Others keep their copy.", confirmLabel: "Remove image" })) { setPreview(false); onDelete?.(); } }} className="grid h-11 w-11 place-items-center rounded-full hover:bg-white/10"><FiTrash2 size={20} /></button></header>
      <div className="flex min-h-0 flex-1 items-center justify-center px-4 pb-[calc(var(--safe-bottom)+1rem)]"><img src={url} alt={attachment.name} className="max-h-full max-w-full object-contain" /></div>
    </div>, document.body)}
  </>;
  return (
    <div className={`flex min-w-0 max-w-full items-center gap-2 rounded-lg px-2 sm:min-w-[180px] ${mine ? "bg-white/15" : "bg-fog-100 dark:bg-white/10"}`}>
      <FiFileText size={22} className="shrink-0" />
      <span className="min-w-0 flex-1 truncate text-sm font-semibold">{attachment.name}</span>
      {onCopy && <button type="button" title="Copy file" aria-label="Copy file" onClick={(event) => { event.stopPropagation(); onCopy(); }} className="grid h-10 w-9 shrink-0 place-items-center"><FiCopy size={16} /></button>}
      <a href={url} download={attachment.name} title="Download file" aria-label={`Download ${attachment.name}`} onClick={(event) => event.stopPropagation()} className="grid h-10 w-9 shrink-0 place-items-center"><FiDownload size={17} /></a>
    </div>
  );
}

export default AttachmentMessage;
