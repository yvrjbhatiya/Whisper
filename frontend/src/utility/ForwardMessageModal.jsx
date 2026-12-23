import { useState } from "react";
import Modal, { fieldClass } from "./Modal";
import Avatar from "./Avatar";
import { FiLock } from "react-icons/fi";

export default function ForwardMessageModal({ rooms, busy, onForward, onClose }) {
  const [query, setQuery] = useState("");
  const matches = rooms.filter((room) => !(room.isDirect && (room.peerDeleted || room.peerUsername === "")) && `${room.displayName || ""} ${room.name || ""} ${room.peerUsername || ""}`.toLowerCase().includes(query.trim().toLowerCase()));
  return <Modal title="Forward to" subtitle="Choose a chat or private room." onClose={onClose}>
    <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search chats" aria-label="Search chats" className={fieldClass} />
    <div className="scroll-thin mt-3 max-h-[45dvh] space-y-1 overflow-y-auto">
      {matches.length ? matches.map((room) => <button key={room.name} type="button" disabled={busy} onClick={() => onForward(room)} className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left hover:bg-fog-100 disabled:opacity-50 dark:hover:bg-white/10">{room.isDirect ? <Avatar avatar={room.peerAvatar} size={36} /> : <span className="grid h-9 w-9 place-items-center rounded-xl bg-iris-500/10 text-iris-600"><FiLock /></span>}<span className="min-w-0 flex-1 truncate text-sm font-semibold">{room.displayName || room.name}</span><span className="text-xs text-iris-600 dark:text-iris-300">{busy ? "Sending…" : "Send"}</span></button>) : <p className="px-3 py-5 text-sm text-ink-600 dark:text-neutral-300">No matching chats.</p>}
    </div>
  </Modal>;
}
