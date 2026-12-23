import { useEffect, useMemo, useState } from "react";
import { FiChevronLeft, FiChevronRight, FiFileText, FiHardDrive, FiTrash2 } from "react-icons/fi";
import { apiFetch } from "../lib/api";
import { clearCachedAttachments, removeCachedAttachment } from "../lib/attachmentCache";
import { notify } from "../lib/notify";
import { useConfirm } from "../lib/confirmation";

const sizeLabel = (size) => size >= 1024 * 1024 ? `${(size / (1024 * 1024)).toFixed(2)} MB` : `${(size / 1024).toFixed(1)} KB`;

export default function StoragePage({ user, token, rooms }) {
  const confirm = useConfirm();
  const [files, setFiles] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [roomName, setRoomName] = useState("");
  const [selected, setSelected] = useState(() => new Set());
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    apiFetch("/api/messages/storage", { token }).then((data) => {
      if (active) setFiles(data.files || []);
    }).catch((err) => { if (active) setError(err.message); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [token, refresh]);

  const groups = useMemo(() => {
    const map = new Map();
    files.forEach((file) => {
      if (!map.has(file.room)) {
        const room = rooms.find((entry) => entry.name === file.room);
        map.set(file.room, { name: file.room, title: room?.displayName || file.room, files: [], sent: 0, received: 0 });
      }
      const group = map.get(file.room);
      group.files.push(file);
      group[String(file.senderId) === String(user.id) ? "sent" : "received"] += file.size || 0;
    });
    return [...map.values()].sort((a, b) => (b.sent + b.received) - (a.sent + a.received));
  }, [files, rooms, user.id]);
  const group = groups.find((item) => item.name === roomName);
  const groupFiles = group?.files || [];
  const allSelected = groupFiles.length > 0 && groupFiles.every((file) => selected.has(file.id));

  const removeSelected = async () => {
    const chosen = groupFiles.filter((file) => selected.has(file.id));
    if (!chosen.length || !(await confirm({ title: "Remove selected files?", description: `Remove ${chosen.length} ${chosen.length === 1 ? "file" : "files"} from your chats and Whisper downloads? Others and files saved outside Whisper are unaffected.`, confirmLabel: "Remove files" }))) return;
    setBusy(true);
    let removed = 0;
    let localFailures = 0;
    for (const file of chosen) {
      try {
        await apiFetch(`/api/messages/${encodeURIComponent(file.id)}/hide`, { method: "POST", token });
        removed++;
        try { await removeCachedAttachment(user.id, file.fileId); } catch { localFailures++; }
        setSelected((previous) => { const next = new Set(previous); next.delete(file.id); return next; });
      } catch (err) { notify.fail(err, `Couldn't remove ${file.name}.`); }
    }
    if (removed) notify.success(`${removed} ${removed === 1 ? "file" : "files"} removed from your view.`);
    if (localFailures) notify.error("Some downloaded copies could not be removed from this device.");
    setRefresh((value) => value + 1);
    setBusy(false);
  };

  const card = "rounded-2xl border border-fog-200 bg-white dark:border-white/10 dark:bg-coal-raised";
  return <div className="space-y-4">
    <p className="text-sm leading-relaxed text-ink-500 dark:text-neutral-400">Shared file sizes by chat. Downloads stay on this device.</p>
    <button type="button" disabled={busy} onClick={async () => {
      if (!(await confirm({ title: "Clear device downloads?", description: "Remove Whisper downloads on this device? Messages and files saved elsewhere stay.", confirmLabel: "Clear downloads" }))) return;
      setBusy(true);
      try { await clearCachedAttachments(user.id); notify.success("Whisper downloads removed from this device."); }
      catch { notify.error("Couldn't clear downloads on this device."); }
      finally { setBusy(false); }
    }} className="rounded-xl border border-fog-300 px-3 py-2 text-sm font-semibold disabled:opacity-50 dark:border-white/15">Clear device downloads</button>
    {loading ? <p role="status" className="text-sm">Loading files…</p> : error ? <div role="alert" className="space-y-2 text-sm text-red-500"><p>{error}</p><button type="button" onClick={() => setRefresh((value) => value + 1)} className="underline">Try again</button></div> : roomName ? <>
      <button type="button" onClick={() => { setRoomName(""); setSelected(new Set()); }} className="inline-flex items-center gap-1 text-sm font-semibold text-iris-600 dark:text-iris-300"><FiChevronLeft />All conversations</button>
      <div className={`${card} p-3 sm:p-4`}>
        <h2 className="break-words text-base font-semibold">{group?.title || roomName}</h2>
        <p className="mt-1 text-xs text-ink-500 dark:text-neutral-400">Sent {sizeLabel(group?.sent || 0)} · Received {sizeLabel(group?.received || 0)}</p>
        {groupFiles.length ? <>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-b border-fog-200 pb-3 dark:border-white/10">
            <label className="flex items-center gap-2 text-sm font-medium"><input type="checkbox" checked={allSelected} disabled={busy} onChange={() => setSelected(allSelected ? new Set() : new Set(groupFiles.map((file) => file.id)))} />Select all</label>
            <button type="button" disabled={!selected.size || busy} onClick={removeSelected} className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-sm font-semibold text-red-600 disabled:opacity-40 dark:text-red-400"><FiTrash2 />Delete ({selected.size})</button>
          </div>
          <ul className="divide-y divide-fog-200 dark:divide-white/10">{groupFiles.map((file) => <li key={file.id}><label className="flex cursor-pointer items-center gap-3 py-3"><input type="checkbox" disabled={busy} checked={selected.has(file.id)} onChange={() => setSelected((previous) => { const next = new Set(previous); if (next.has(file.id)) next.delete(file.id); else next.add(file.id); return next; })} aria-label={`Select ${file.name}`} /><FiFileText className="shrink-0 text-iris-600 dark:text-iris-300" size={20} /><span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">{file.name}</span><span className="block text-xs text-ink-500 dark:text-neutral-400">{String(file.senderId) === String(user.id) ? "Sent by you" : `From ${file.sender || "member"}`} · {sizeLabel(file.size || 0)}</span></span></label></li>)}</ul>
        </> : <p className="mt-4 text-sm text-ink-500 dark:text-neutral-400">No files in this conversation.</p>}
      </div>
    </> : groups.length ? <div className={`${card} divide-y divide-fog-200 dark:divide-white/10`}>{groups.map((item) => <button type="button" key={item.name} onClick={() => { setRoomName(item.name); setSelected(new Set()); }} className="flex w-full items-center gap-3 p-4 text-left hover:bg-fog-50 dark:hover:bg-white/5"><span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-fog-100 text-iris-600 dark:bg-white/5 dark:text-iris-300"><FiHardDrive size={18} /></span><span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">{item.title}</span><span className="block text-xs text-ink-500 dark:text-neutral-400">Sent {sizeLabel(item.sent)} · Received {sizeLabel(item.received)}</span></span><span className="text-xs font-semibold">{sizeLabel(item.sent + item.received)}</span><FiChevronRight className="shrink-0 text-ink-400" /></button>)}</div> : <p className={`${card} p-4 text-sm text-ink-500 dark:text-neutral-400`}>No shared files yet.</p>}
  </div>;
}
