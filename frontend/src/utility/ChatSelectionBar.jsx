import { FiArrowLeft, FiBell, FiBellOff, FiTrash2 } from "react-icons/fi";
import { LuPin } from "react-icons/lu";

export default function ChatSelectionBar({ count = 1, allPinned = false, allMuted = false, pinPending, mutePending, onClose, onPin, onMute, onDelete }) {
  const button = "grid h-10 w-10 shrink-0 place-items-center rounded-xl transition hover:bg-fog-100 disabled:opacity-50 dark:hover:bg-white/10";
  return <div data-chat-selection-toolbar className="flex w-full min-w-0 items-center gap-1">
    <button type="button" aria-label="Close chat selection" title="Back" onClick={onClose} className={button}><FiArrowLeft size={20} /></button>
    <span className="min-w-0 flex-1 px-1 text-sm font-semibold" aria-label={`${count} chats selected`}>{count}</span>
    <button type="button" disabled={pinPending} aria-label={allPinned ? "Unpin selected chats" : "Pin selected chats"} title={allPinned ? "Unpin" : "Pin"} onClick={onPin} className={`${button} ${allPinned ? "text-iris-600 dark:text-iris-300" : ""}`}><LuPin size={19} /></button>
    <button type="button" disabled={mutePending} aria-label={allMuted ? "Unmute selected chats" : "Mute selected chats"} title={allMuted ? "Unmute" : "Mute"} onClick={onMute} className={button}>{allMuted ? <FiBell size={19} /> : <FiBellOff size={19} />}</button>
    <button type="button" disabled={pinPending || mutePending} aria-label="Delete chat" title="Delete chat" onClick={onDelete} className={button}><FiTrash2 size={19} /></button>
  </div>;
}
