import { useActions } from "../lib/useActions";
import { useEffect, useMemo, useState } from "react";
import { FiChevronLeft, FiChevronRight, FiFileText, FiHardDrive, FiTrash2, FiArrowUpRight, FiArrowDownLeft, FiMessageCircle, FiRefreshCw } from "react-icons/fi";
import { apiFetch } from "../lib/api";
import { attachmentCacheUsage, ATTACHMENT_CACHE_LIMIT, clearCachedAttachments, removeCachedAttachment } from "../lib/attachmentCache";
import { notify } from "../lib/notify";
import { chatTitle } from "../lib/chatTitle";
import { ordinaryItems } from "../lib/chatLockPolicy";
import { useConfirm } from "../lib/confirmation";
import { GifPrivacy } from "./Giphy";

const bytes = (size) => Math.max(0, Number(size) || 0);
const sizeLabel = (size) => {
  const n = bytes(size);
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(2)} GB`;
  if (n >= 1024 ** 2) return `${(n / 1024 ** 2).toFixed(2)} MB`;
  if (n >= 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${n} B`;
};
const card = "min-w-0 rounded-2xl border border-fog-200 bg-white dark:border-white/10 dark:bg-coal-raised";
const muted = "text-xs leading-relaxed text-ink-500 dark:text-neutral-400";
const tile = "grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-fog-100 text-iris-600 dark:bg-white/5 dark:text-iris-300";
const checkbox = "h-5 w-5 shrink-0 cursor-pointer accent-iris-600 disabled:opacity-50";
const row = "flex min-h-[72px] w-full min-w-0 items-center gap-3 px-3 py-3 text-left transition sm:px-4";
const hover = "hover:bg-fog-50 dark:hover:bg-white/5 disabled:opacity-50";

function UsageBar({ sent, received }) {
  const total = sent + received;
  return <div className="flex h-2.5 overflow-hidden rounded-full bg-fog-100 dark:bg-white/10" role="img" aria-label={`Sent ${sizeLabel(sent)}, received ${sizeLabel(received)}`}>
    {total > 0 && <><span className="bg-iris-600" style={{ width: `${sent / total * 100}%` }} /><span className="bg-iris-300" style={{ width: `${received / total * 100}%` }} /></>}
  </div>;
}
function Breakdown({ sent, received }) {
  return <div className="grid grid-cols-2 gap-3">
    {[["Sent", sent, FiArrowUpRight, "bg-iris-600"], ["Received", received, FiArrowDownLeft, "bg-iris-300"]].map(([label, value, Icon, color]) => <div key={label} className="min-w-0 rounded-xl bg-fog-50 p-3 dark:bg-white/5">
      <div className={`flex items-center gap-1.5 ${muted}`}><span className={`h-2 w-2 shrink-0 rounded-full ${color}`} /><span>{label}</span><Icon className="ml-auto shrink-0" size={14} /></div>
      <p className="mt-1 break-words text-base font-bold tabular-nums sm:text-lg">{sizeLabel(value)}</p>
    </div>)}
  </div>;
}

export default function StoragePage({ user, token, rooms = [], storageCacheRef, lockedRooms }) {
  const confirm = useConfirm();
  const getCached = () => {
    const cache = storageCacheRef?.current;
    return cache?.owner === String(user.id) && cache.files && Date.now() - cache.savedAt < 30000 ? cache.files : null;
  };
  const [files, setFiles] = useState(() => getCached() || []);
  const [loading, setLoading] = useState(() => !getCached());
  const [error, setError] = useState("");
  const [roomName, setRoomName] = useState("");
  const [selected, setSelected] = useState(() => new Set());
  const { run, pending } = useActions();
  const busy = pending.has("room:" + roomName);
  const clearing = pending.has("clear-downloads");
  const [refresh, setRefresh] = useState(0);
  const [deviceUsage, setDeviceUsage] = useState(null);
  useEffect(() => {
    let active = true;
    const read = () => attachmentCacheUsage(user.id).then((usage) => { if (active) setDeviceUsage(usage); }).catch(() => {});
    read();
    window.addEventListener("whisper-attachment-cache", read);
    return () => { active = false; window.removeEventListener("whisper-attachment-cache", read); };
  }, [user.id]);
  useEffect(() => {
    let active = true;
    const cache = storageCacheRef?.current;
    const revision = cache?.revision;
    setLoading(!getCached() && !files.length);
    setError("");
    apiFetch("/api/messages/storage", { token })
      .then(data => {
        if (!active) return;
        if (cache && revision !== cache.revision) { setRefresh(value => value + 1); return; }
        const next = data.files || [];
        setFiles(next);
        if (cache) { cache.files = next; cache.owner = String(user.id); cache.savedAt = Date.now(); }
      })
      .catch(err => {
        if (!active) return;
        if (files.length) notify.fail(err, "Couldn't refresh shared files.");
        else setError(err.message || "Couldn't load files.");
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, refresh, user.id, storageCacheRef]);
  const groups = useMemo(() => {
    const map = new Map();
    ordinaryItems(files, lockedRooms).forEach(file => {
      if (!map.has(file.room)) {
        const room = rooms.find(entry => entry.name === file.room);
        map.set(file.room, { name: file.room, title: chatTitle(room), files: [], sent: 0, received: 0 });
      }
      const group = map.get(file.room);
      group.files.push(file);
      group[String(file.senderId) === String(user.id) ? "sent" : "received"] += bytes(file.size);
    });
    return [...map.values()].sort((a,b) => b.sent + b.received - a.sent - a.received);
  }, [files, rooms, user.id, lockedRooms]);
  const totals = groups.reduce((sum,g) => ({ sent: sum.sent + g.sent, received: sum.received + g.received }), { sent: 0, received: 0 });
  const total = totals.sent + totals.received;
  const group = groups.find(item => item.name === roomName);
  const groupFiles = group?.files || [];
  const chosen = groupFiles.filter(file => selected.has(file.id));
  const selectedSize = chosen.reduce((sum,file) => sum + bytes(file.size), 0);
  const allSelected = groupFiles.length > 0 && chosen.length === groupFiles.length;
  const removeSelected = async () => {
    if (busy || !chosen.length) return;
    if (!(await confirm({ title: "Remove selected files?", description: `Remove ${chosen.length} ${chosen.length === 1 ? "file" : "files"} from your chats and Whisper downloads? Others and files saved outside Whisper are unaffected.`, confirmLabel: "Remove files" }))) return;
    return run("room:" + roomName, async () => {
      let localFailures = 0;
      for (const file of chosen) {
        try {
          await apiFetch(`/api/messages/${encodeURIComponent(file.id)}/hide`, { method: "POST", token });
          try { await removeCachedAttachment(user.id, file.fileId); } catch { localFailures++; }
          const cache = storageCacheRef?.current;
          if (cache?.owner === String(user.id)) {
            cache.revision++;
            if (cache.files) cache.files = cache.files.filter(item => item.id !== file.id);
          }
          setFiles(previous => previous.filter(item => item.id !== file.id));
          setSelected(previous => { const next = new Set(previous); next.delete(file.id); return next; });
        } catch (err) { notify.fail(err, `Couldn't remove ${file.name}.`); }
      }
      if (localFailures) notify.error("Some downloaded copies could not be removed from this device.");
    });
  };
  const clearDownloads = async () => {
    if (clearing || !(await confirm({ title: "Clear device downloads?", description: "Remove Whisper downloads on this device? Messages and files saved elsewhere stay.", confirmLabel: "Clear downloads" }))) return;
    return run("clear-downloads", async () => {
      try { await clearCachedAttachments(user.id); }
      catch { notify.error("Couldn't clear downloads on this device."); }
    });
  };
  return <div className="w-full min-w-0 page-stack">
    {roomName && <button type="button" onClick={() => { setRoomName(""); setSelected(new Set()); }} className="inline-flex min-h-[44px] items-center gap-1.5 text-sm font-semibold text-iris-600 disabled:opacity-50 dark:text-iris-300"><FiChevronLeft size={18}/>All conversations</button>}
    {loading ? <div className={`${card} p-5 text-center ${muted}`} role="status">Loading files…</div> : error ? <div className={`${card} space-y-3 p-4`} role="alert"><p className="break-words text-sm text-red-600 dark:text-red-400">{error}</p><button type="button" onClick={() => setRefresh(v => v + 1)} className="inline-flex min-h-[44px] items-center gap-2 text-sm font-semibold text-iris-600 dark:text-iris-300"><FiRefreshCw/>Try again</button></div> : roomName ? <>
      <section className={`${card} space-y-4 card-pad`}>
        <div className="flex min-w-0 items-center gap-3"><span className={tile}><FiMessageCircle size={20}/></span><div className="min-w-0 flex-1"><h2 className="break-words font-display text-lg font-bold">{group?.title || chatTitle(rooms.find((item) => item.name === roomName))}</h2><p className={muted}>{groupFiles.length} files · {sizeLabel((group?.sent || 0) + (group?.received || 0))}</p></div></div>
        <UsageBar sent={group?.sent || 0} received={group?.received || 0}/><Breakdown sent={group?.sent || 0} received={group?.received || 0}/>
      </section>
      <section className="space-y-2"><p className={`px-1 ${muted}`}>Select files to remove from your view and Whisper downloads.</p>
        <div className={`${card} overflow-hidden`}>
          {groupFiles.length ? <><div className="flex min-h-[56px] items-center justify-between gap-3 border-b border-fog-200 px-3 py-2 dark:border-white/10 sm:px-4"><label className="flex min-h-[44px] cursor-pointer items-center gap-3 text-sm font-semibold"><input type="checkbox" className={checkbox} checked={allSelected} disabled={busy} onChange={() => setSelected(allSelected ? new Set() : new Set(groupFiles.map(file => file.id)))}/>Select all</label><span className={muted}>{chosen.length} selected</span></div>
          <ul className="divide-y divide-fog-200 dark:divide-white/10">{groupFiles.map(file => <li key={file.id}><label className={`${row} cursor-pointer ${hover}`}><input type="checkbox" className={checkbox} disabled={busy && selected.has(file.id)} checked={selected.has(file.id)} aria-label={`Select ${file.name}`} onChange={() => setSelected(previous => { const next = new Set(previous); if (next.has(file.id)) next.delete(file.id); else next.add(file.id); return next; })}/><span className={tile}><FiFileText size={18}/></span><span className="min-w-0 flex-1"><span className="block break-words text-sm font-medium">{file.name}</span><span className={`mt-0.5 block break-words ${muted}`}>{String(file.senderId) === String(user.id) ? "Sent by you" : `From ${file.sender || "member"}`}</span></span><span className="shrink-0 text-xs font-semibold tabular-nums">{sizeLabel(file.size)}</span></label></li>)}</ul></> : <p className={`p-4 ${muted}`}>No files in this conversation.</p>}
        </div>
      </section>
      {groupFiles.length > 0 && <div className={`${card} flex flex-wrap items-center gap-3 p-3 sm:p-4`}><div className="min-w-0 flex-1"><p className="text-sm font-semibold">{chosen.length} selected</p><p className={muted}>{sizeLabel(selectedSize)}</p></div><button type="button" disabled={busy || !chosen.length} onClick={removeSelected} className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-red-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-40"><FiTrash2 size={16}/>{busy ? "Removing…" : "Remove"}</button></div>}
    </> : <>
      <section className={`${card} space-y-4 card-pad`}>
        <div className="flex items-center gap-3"><div className="min-w-0 flex-1"><p className="text-sm text-ink-500 dark:text-neutral-400">Total shared files</p><h2 className="mt-1 break-words font-display text-2xl font-bold tabular-nums sm:text-3xl">{sizeLabel(total)}</h2><p className={`mt-1 ${muted}`}>{groups.reduce((sum, item) => sum + item.files.length, 0)} files across {groups.length} conversations</p></div><span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-fog-100 text-iris-600 dark:bg-white/5 dark:text-iris-300"><FiHardDrive size={24}/></span></div>
        <UsageBar {...totals}/><Breakdown {...totals}/>
      </section>
      <section className="space-y-2"><p className="px-1 text-sm leading-relaxed text-ink-500 dark:text-neutral-400">Manage files shared in your conversations.</p><div className={`${card} overflow-hidden`}>
        <div className="flex items-center justify-between gap-2 border-b border-fog-200 px-3 py-3 dark:border-white/10 sm:px-4"><h2 className="text-sm font-semibold">Conversations</h2><span className={muted}>Largest first</span></div>
        {groups.length ? <div className="divide-y divide-fog-200 dark:divide-white/10">{groups.map(item => <button key={item.name} type="button" onClick={() => { setRoomName(item.name); setSelected(new Set()); }} className={`w-full min-w-0 space-y-3 px-3 py-3 text-left transition sm:px-4 ${hover}`}><div className="flex min-w-0 items-center gap-3"><span className={tile}><FiMessageCircle size={18}/></span><span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">{item.title}</span><span className={`mt-0.5 block ${muted}`}>Sent {sizeLabel(item.sent)} · Received {sizeLabel(item.received)}</span></span><span className="shrink-0 text-xs font-semibold tabular-nums">{sizeLabel(item.sent + item.received)}</span><FiChevronRight size={16} className="shrink-0 text-ink-400"/></div><div className="h-1 overflow-hidden rounded-full bg-fog-100 dark:bg-white/10" role="img" aria-label={`${total ? Math.round((item.sent + item.received) / total * 100) : 0}% of total shared file size`}><div className="h-full rounded-full bg-iris-500" style={{ width: `${total ? (item.sent + item.received) / total * 100 : 0}%` }}/></div></button>)}</div> : <p className={`p-4 ${muted}`}>No shared files yet.</p>}
      </div></section>
    </>}
    {!roomName && <section className="space-y-2">
      <p className="px-1 text-sm leading-relaxed text-ink-500 dark:text-neutral-400">
        {deviceUsage ? `${sizeLabel(deviceUsage.bytes)} cached on this device · ${sizeLabel(ATTACHMENT_CACHE_LIMIT)} cache limit` : "Manage downloaded copies on this device."}
      </p>
      <div className={`${card} overflow-hidden`}><button type="button" disabled={clearing} aria-busy={clearing} onClick={clearDownloads} className={`${row} ${hover}`}><span className={tile}><FiTrash2 size={18}/></span><span className="min-w-0 flex-1"><span className="block text-sm font-semibold">Clear device downloads</span><span className={`mt-0.5 block ${muted}`}>Keep messages, pending uploads and files saved elsewhere.</span></span><FiChevronRight size={16} className="shrink-0 text-ink-400"/></button></div>
    </section>}
    {!roomName && <section className="space-y-2">
      <h3 className="px-1 text-xs font-medium text-iris-600 dark:text-iris-300">GIFs</h3>
      <div className={`${card} p-2`}><GifPrivacy account={user.id} /></div>
    </section>}
  </div>;
}
