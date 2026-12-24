import { FiArrowLeft, FiBell, FiBellOff, FiTrash2 } from "react-icons/fi";
import { LuPin } from "react-icons/lu";

export default function ChatSelectionBar({ room, pinPending, mutePending, onClose, onPin, onMute, onDelete }) {
  const button = "grid h-10 w-10 shrink-0 place-items-center rounded-xl transition hover:bg-fog-100 disabled:opacity-50 dark:hover:bg-white/10";
  return <div data-chat-selection-toolbar className="flex w-full min-w-0 items-center gap-1">
    <button type="button" aria-label="Close chat selection" title="Back" onClick={onClose} className={button}><FiArrowLeft size={20} /></button>
    <span className="min-w-0 flex-1 px-1 text-sm font-semibold" aria-label="One chat selected">1</span>
    <button type="button" disabled={pinPending} aria-label={room.pinned ? "Unpin chat" : "Pin chat"} title={room.pinned ? "Unpin" : "Pin"} onClick={onPin} className={`${button} ${room.pinned ? "text-iris-600 dark:text-iris-300" : ""}`}><LuPin size={19} /></button>
    <button type="button" disabled={mutePending} aria-label={room.muted ? "Unmute notifications" : "Mute notifications"} title={room.muted ? "Unmute" : "Mute"} onClick={onMute} className={button}>{room.muted ? <FiBell size={19} /> : <FiBellOff size={19} />}</button>
    <button type="button" disabled={pinPending || mutePending} aria-label="Delete chat" title="Delete chat" onClick={onDelete} className={button}><FiTrash2 size={19} /></button>
  </div>;
}
