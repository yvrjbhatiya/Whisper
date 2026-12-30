import { useActions } from "../lib/useActions";
import { useEffect, useMemo, useState } from "react";
import { FiChevronDown, FiFileText, FiHardDrive, FiTrash2 } from "react-icons/fi";
import AttachmentMessage from "./AttachmentMessage";
import { useConfirm } from "../lib/confirmation";
import { loadMessageHistory } from "../lib/messageHistory";

export default function RoomSharedContent({ roomName, messages, token, viewerId, onForward, onHide, revision }) {
  const confirm = useConfirm();
  const [section, setSection] = useState("media");
  const [storageOpen, setStorageOpen] = useState(false);
  const { run, pending } = useActions();
  const [shared, setShared] = useState(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setShared(null);
    setError("");
    loadMessageHistory(roomName, token, { shared: 1 }, revision)
      .then((rows) => { if (active) setShared(rows); })
      .catch((failure) => { if (active) setError(failure.message); });
    return () => { active = false; };
  }, [roomName, token, attempt, revision]);
  const loading = !shared && !error && !messages.some(row => row.room === roomName && !row.pendingState && (row.attachment || row.voice));
  const visible = useMemo(() => {
    const rows = new Map((shared || []).map((message) => [String(message._id), message]));
    for (const message of messages) {
      if (message.room === roomName && !message.pendingState) rows.set(String(message._id), message);
    }
    return [...rows.values()].filter((message) => !message.deleted);
  }, [messages, roomName, shared]);
  const isMedia = (message) => /^(image|video)\//.test(message.attachment?.mimeType || "");
  const media = visible.filter((message) => message.attachment?.id && isMedia(message));
  const docs = visible.filter((message) => message.attachment?.id && !isMedia(message));
  const links = visible.flatMap((message) => (message.text?.match(/https?:\/\/[^\s<>]+/gi) || []).map((url, index) => ({ id: `${message._id}-${index}`, url })));
  const stored = visible.filter((message) => message.attachment?.id || message.voice?.id);
  const remove = async (message) => {
    if (pending.has(message._id) || !(await confirm({ title: "Remove item?", description: "Remove this item for you? Others keep their copy.", confirmLabel: "Remove item" }))) return;
    return run(message._id, async () => {
      if (await onHide(message)) setShared((rows) => rows?.filter((row) => row._id !== message._id));
    });
  };
  const tabs = [{ key: "media", label: "Media", count: media.length }, { key: "links", label: "Links", count: links.length }, { key: "docs", label: "Docs", count: docs.length }];
  const items = section === "media" ? media : docs;
  return <section className="rounded-2xl border border-fog-200 bg-white p-3 dark:border-white/10 dark:bg-coal-raised sm:p-4">
    <div role="tablist" aria-label="Group shared content" className="flex gap-1 rounded-xl bg-fog-100 p-1 dark:bg-white/5">{tabs.map((tab) => <button key={tab.key} type="button" role="tab" aria-selected={section === tab.key} onClick={() => setSection(tab.key)} className={`flex min-w-0 flex-1 items-center min-h-10 justify-center gap-1 rounded-lg px-1 py-2 text-xs font-semibold sm:gap-1.5 sm:px-2 sm:text-sm ${section === tab.key ? "bg-white text-iris-600 dark:bg-white/10 dark:text-iris-300" : "text-ink-500 dark:text-neutral-400"}`}>{tab.label}<span className="rounded-md bg-fog-200 px-1.5 py-0.5 text-[0.625rem] dark:bg-white/5">{tab.count > 99 ? "99+" : tab.count}</span></button>)}</div>
    <div role="tabpanel" className="mt-3">
      {error && <p role="status" className="mb-2 text-xs">{error} <button type="button" onClick={() => setAttempt(attempt + 1)}>Retry</button></p>}
      {loading ? <p role="status" className="px-2 py-5 text-sm text-ink-500 dark:text-neutral-400">Loading shared items…</p> : section === "links" ? (links.length ? <ul className="space-y-1">{links.map((link) => <li key={link.id}><a href={link.url} target="_blank" rel="noopener noreferrer" className="block break-all rounded-xl p-2 text-sm text-iris-600 hover:bg-fog-100 dark:text-iris-300 dark:hover:bg-white/5">{link.url}</a></li>)}</ul> : <p className="px-2 py-6 text-center text-xs text-ink-500 dark:text-neutral-400">No shared links yet.</p>) : items.length ? <div className={section === "media" ? "grid grid-cols-2 gap-2 sm:grid-cols-3" : "space-y-2"}>{items.map((item) => <div key={item._id} className="min-w-0 overflow-hidden rounded-xl"><AttachmentMessage attachment={item.attachment} token={token} accountId={viewerId} mine={String(item.userId) === String(viewerId)} compact={section === "media"} onForward={() => onForward(item)} onDelete={() => onHide(item)} /></div>)}</div> : <p className="px-2 py-6 text-center text-xs text-ink-500 dark:text-neutral-400">{section === "media" ? "No shared photos or videos yet." : "No shared documents yet."}</p>}
    </div>
    <div className="mt-3 border-t border-fog-200 pt-2 dark:border-white/10">
      <button type="button" aria-expanded={storageOpen} onClick={() => setStorageOpen((open) => !open)} className="flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left hover:bg-fog-100 dark:hover:bg-white/5"><span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-fog-100 text-iris-600 dark:bg-white/5 dark:text-iris-300"><FiHardDrive size={18} /></span><span className="min-w-0 flex-1"><span className="block text-sm font-semibold">Manage storage</span><span className="block text-xs text-ink-500 dark:text-neutral-400">{stored.length} shared {stored.length === 1 ? "item" : "items"}</span></span><FiChevronDown className={`transition-transform ${storageOpen ? "rotate-180" : ""}`} /></button>
      {storageOpen && <div className="space-y-2 px-2 pb-2 pt-3"><p className="text-xs text-ink-500 dark:text-neutral-400">Remove for you. Others and files saved outside Whisper stay.</p>{loading ? <p className="text-xs">Loading storage…</p> : stored.length ? stored.map((item) => <div key={item._id} className="flex items-center gap-3 rounded-xl bg-fog-50 p-2.5 dark:bg-white/5"><FiFileText size={18} className="shrink-0 text-ink-500" /><span className="min-w-0 flex-1 truncate text-xs font-medium sm:text-sm">{item.attachment?.name || "Voice message"}</span><button type="button" disabled={pending.has(item._id)} aria-busy={pending.has(item._id)} onClick={() => remove(item)} aria-label={`Remove ${item.attachment?.name || "voice message"} for me`} className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-red-500 hover:bg-red-500/10 disabled:opacity-50"><FiTrash2 size={16} /></button></div>) : <p className="py-4 text-center text-xs text-ink-500 dark:text-neutral-400">No shared files or voice messages.</p>}</div>}
    </div>
  </section>;
}
