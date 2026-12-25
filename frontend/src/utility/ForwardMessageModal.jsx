import { useState } from "react";
import { FiCheck } from "react-icons/fi";
import Modal, { fieldClass } from "./Modal";
import Avatar from "./Avatar";
import RoomIcon from "./RoomIcon";
import { chatTitle } from "../lib/chatTitle";

export default function ForwardMessageModal({ rooms, busy, onForward, onClose }) {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState([]);
  const matches = rooms.filter((room) => !(room.isDirect && (room.peerDeleted || room.peerUsername === "")) && `${chatTitle(room)} ${room.peerUsername || ""}`.toLowerCase().includes(query.trim().toLowerCase()));
  return <Modal title="Forward to" subtitle="Choose a chat or private group." onClose={onClose}>
    <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search chats" aria-label="Search chats" className={fieldClass} />
    <div className="scroll-thin mt-3 max-h-[45dvh] space-y-1 overflow-y-auto">
      {matches.length ? matches.map((room) => { const active = selected.includes(room.name); return <button key={room.name} type="button" disabled={busy} aria-pressed={active} onClick={() => setSelected((previous) => active ? previous.filter((name) => name !== room.name) : [...previous, room.name])} className={`flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left disabled:opacity-50 ${active ? "bg-iris-500/10" : "hover:bg-fog-100 dark:hover:bg-white/10"}`}>{room.isDirect ? <Avatar avatar={room.peerAvatar} size={36} /> : <RoomIcon icon={room.icon} size={36} />}<span className="min-w-0 flex-1 truncate text-sm font-semibold">{chatTitle(room)}</span><span className={`grid h-6 w-6 place-items-center rounded-full border ${active ? "border-iris-600 bg-iris-600 text-ink-950" : "border-fog-300 dark:border-white/20"}`}>{active && <FiCheck size={15} />}</span></button>; }) : <p className="px-3 py-5 text-sm text-ink-600 dark:text-neutral-300">No matching chats.</p>}
    </div>
    <button type="button" disabled={busy || !selected.length} onClick={() => onForward(rooms.filter((room) => selected.includes(room.name)))} className="mt-3 min-h-11 w-full rounded-xl bg-iris-600 px-4 py-2 text-sm font-semibold text-ink-950 disabled:opacity-50">{busy ? "Sending…" : `Forward to ${selected.length || "chat"}${selected.length === 1 ? "" : "s"}`}</button>
  </Modal>;
}
