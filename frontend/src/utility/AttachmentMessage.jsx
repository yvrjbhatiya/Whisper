import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { FiCopy, FiDownload, FiFileText, FiShare2, FiTrash2, FiX } from "react-icons/fi";
import { API_URL } from "../lib/config";
import { Capacitor, registerPlugin } from "@capacitor/core";
import { notify } from "../lib/notify";
import { cacheAttachment, cachedAttachment, loadCachedAttachment } from "../lib/attachmentCache";
import { authenticatedFetch } from "../lib/api";
import { useConfirm } from "../lib/confirmation";
import ZoomableImage from "./ZoomableImage";

const SaveImage = registerPlugin("SaveImage");
const FileOpen = registerPlugin("FileOpen");

function AttachmentMessage({ attachment, token, accountId, mine, onForward, onCopy, onDelete, onRequestDelete, compact = false }) {
  const confirm = useConfirm();
  const [url, setUrl] = useState("");
  const [failed, setFailed] = useState(false);
  const [preview, setPreview] = useState(false);
  const [pdfPreview, setPdfPreview] = useState(null);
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

  const saveFile = async (event) => {
    event?.stopPropagation();
    try {
      if (Capacitor.getPlatform() !== "android") {
        const link = document.createElement("a"); link.href = url; link.download = attachment.name; link.click(); return;
      }
      const blob = await (await fetch(url)).blob();
      const dataUrl = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(blob); });
      const result = await SaveImage.save({ name: attachment.name, mimeType: attachment.mimeType, data: String(dataUrl).split(",")[1] });
      if (!result?.cancelled) notify.success(image ? "Image saved." : "File saved.");
    } catch { notify.error("Couldn't save the file. Please try again."); }
  };

  const openFile = async (event) => {
    event.stopPropagation();
    try {
      if (Capacitor.getPlatform() === "android") {
        const blob = await (await fetch(url)).blob();
        const dataUrl = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = reject;
          reader.readAsDataURL(blob);
        });
        await FileOpen.open({ name: attachment.name, mimeType: attachment.mimeType, data: String(dataUrl).split(",")[1] });
      } else {
        const link = document.createElement("a");
        link.href = url;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.click();
      }
    } catch (error) { notify.error(error?.message || "Couldn't open this file."); }
  };

  useEffect(() => {
    setUrl("");
    setFailed(false);
    setPdfPreview(null);
  }, [attachment.id, mine, image]);

  useEffect(() => {
    if (!url || attachment.mimeType !== "application/pdf" || Capacitor.getPlatform() !== "android") return undefined;
    let cancelled = false;
    fetch(url).then((response) => response.blob()).then((blob) => new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(",")[1]);
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    })).then((data) => FileOpen.thumbnail({ data })).then((result) => { if (!cancelled) setPdfPreview(result); }).catch(() => {});
    return () => { cancelled = true; };
  }, [url, attachment.mimeType]);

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

  if (image && !url) return <button type="button" data-reply-swipe="true" onClick={(event) => { event.stopPropagation(); if (loading) return; if (!requested) setRequestedId(String(attachment.id)); else setAttempt((value) => value + 1); }} disabled={loading || !checked} aria-label={loading ? "Downloading image" : failed ? "Retry image download" : "Download image"} className={`relative grid ${compact ? "h-24 w-full sm:h-28" : "h-44 w-56"} max-w-full place-items-center overflow-hidden rounded-xl bg-gradient-to-br from-iris-300/60 via-fog-300 to-iris-600/50 text-white disabled:cursor-wait`}>
    <span aria-hidden="true" className="absolute inset-4 rounded-full bg-white/20 blur-2xl" />
    <span className={`relative grid ${compact ? "h-8 w-8" : "h-12 w-12"} place-items-center rounded-full bg-black/45 ${loading ? "border-2 border-white/30 border-t-white animate-spin" : ""}`}>{!loading && <FiDownload size={compact ? 16 : 21} />}</span>
  </button>;
  if (failed) return <button type="button" onClick={(event) => { event.stopPropagation(); setAttempt((value) => value + 1); }} className="text-sm underline">File unavailable · tap to retry</button>;
  if (!url) return <span role="status" className="inline-flex items-center gap-2 text-sm opacity-80"><span className="h-5 w-5 animate-spin rounded-full border-2 border-current border-t-transparent" />Loading file…</span>;
  if (image) return <>
    <button type="button" data-reply-swipe="true" aria-label="Open image preview" className="block w-full overflow-hidden rounded-xl" onClick={(event) => { event.stopPropagation(); setPreview(true); }}><img src={url} alt={attachment.name} className={compact ? "h-24 w-full object-cover sm:h-28" : "block max-h-64 w-full object-contain"} /></button>
    {preview && createPortal(<div role="dialog" aria-modal="true" aria-label="Image preview" className="fixed inset-0 z-[90] flex flex-col bg-black/95 text-white" onPointerDown={(event) => event.stopPropagation()} onContextMenu={(event) => event.stopPropagation()} onClick={(event) => event.stopPropagation()}>
      <header className="flex items-center gap-2 px-4 pt-[calc(var(--safe-top)+0.75rem)] pb-3"><button type="button" aria-label="Close image" onClick={() => setPreview(false)} className="grid h-11 w-11 place-items-center rounded-full hover:bg-white/10"><FiX size={21} /></button><span className="min-w-0 flex-1 truncate text-sm font-semibold">{attachment.name}</span>{onCopy && <button type="button" onClick={() => { onCopy(); setPreview(false); }} aria-label="Copy image" title="Copy image" className="grid h-11 w-11 shrink-0 place-items-center rounded-full hover:bg-white/10"><FiCopy size={20} /></button>}<button type="button" onClick={saveFile} aria-label="Save image" title="Save image" className="grid h-11 w-11 place-items-center rounded-full hover:bg-white/10"><FiDownload size={20} /></button><button type="button" aria-label="Forward image" title="Forward image" onClick={() => { setPreview(false); onForward?.(); }} className="grid h-11 w-11 place-items-center rounded-full hover:bg-white/10"><FiShare2 size={20} /></button><button type="button" aria-label="Delete image" title="Delete image" onClick={async () => { if (onRequestDelete) { setPreview(false); onRequestDelete(); } else if (await confirm({ title: "Remove image?", description: "Remove this image for you? Others keep their copy.", confirmLabel: "Remove image" })) { setPreview(false); onDelete?.(); } }} className="grid h-11 w-11 place-items-center rounded-full hover:bg-white/10"><FiTrash2 size={20} /></button></header>
      <ZoomableImage src={url} alt={attachment.name} />
    </div>, document.body)}
  </>;
  return (
    <div className={`w-full max-w-full overflow-hidden rounded-xl ${mine ? "bg-white/15" : "bg-fog-100 dark:bg-white/10"}`}>
      {attachment.mimeType === "application/pdf" && (pdfPreview?.data || Capacitor.getPlatform() !== "android") && <button type="button" data-reply-swipe="true" aria-label={`Open ${attachment.name}`} onClick={openFile} className="block h-28 w-full overflow-hidden bg-white">
        {pdfPreview?.data ? <img src={`data:image/jpeg;base64,${pdfPreview.data}`} alt="" className="h-full w-full object-cover object-top" /> : <iframe title="PDF preview" src={`${url}#toolbar=0&navpanes=0&scrollbar=0&view=FitH`} tabIndex={-1} className="pointer-events-none h-[400px] w-full border-0" />}
      </button>}
      <div className="flex w-full min-w-0 items-center">
      <button type="button" data-reply-swipe="true" onClick={openFile} className="flex min-w-0 flex-1 items-center gap-3 px-1.5 py-2 text-left" aria-label={`Open ${attachment.name}`}>
        <span className="grid h-12 w-12 shrink-0 place-items-center rounded-lg bg-black/10 dark:bg-white/10"><FiFileText size={24} /></span>
        <span className="min-w-0 flex-1"><span className="block break-all text-sm font-semibold">{attachment.name}</span><span className="mt-1 block text-xs opacity-75">{pdfPreview?.pages ? `${pdfPreview.pages} ${pdfPreview.pages === 1 ? "page" : "pages"} · ` : ""}{attachment.size ? `${attachment.size < 1048576 ? `${Math.max(1, Math.round(attachment.size / 1024))} KB` : `${(attachment.size / 1048576).toFixed(1)} MB`} · ` : ""}{attachment.mimeType === "application/pdf" ? "PDF" : "Text file"} · Tap to open</span></span>
      </button>
      <button type="button" onPointerDown={(event) => event.stopPropagation()} onClick={saveFile} aria-label={`Download ${attachment.name}`} title="Download file" className="mr-1.5 grid h-11 w-11 shrink-0 place-items-center rounded-full hover:bg-black/10 dark:hover:bg-white/10"><FiDownload size={19} /></button>
      </div>
    </div>
  );
}

export default AttachmentMessage;
