import { useEffect } from "react";
import { FiCheck, FiUser, FiUsers } from "react-icons/fi";
import { AVATARS, ROOM_ICONS } from "../lib/avatars";
import Avatar from "./Avatar";
import RoomIcon from "./RoomIcon";
import Modal from "./Modal";

export default function AvatarPicker({ group = false, value, onSelect, onClose }) {
  useEffect(() => {
    window.__whisperCloseAvatarPicker = onClose;
    return () => { if (window.__whisperCloseAvatarPicker === onClose) delete window.__whisperCloseAvatarPicker; };
  }, [onClose]);

  const choices = group ? ROOM_ICONS : AVATARS;
  return <Modal title={group ? "Choose group avatar" : "Choose avatar"} icon={group ? FiUsers : FiUser} onClose={onClose}>
    <div role="radiogroup" aria-label={group ? "Group avatars" : "Your avatar"} className="grid grid-cols-3 gap-3 min-[320px]:grid-cols-4 sm:grid-cols-5">
      {choices.map((choice) => {
        const selected = value === choice.id;
        return <button key={choice.id} type="button" role="radio" aria-checked={selected} aria-label={choice.label} title={choice.label} onClick={() => onSelect(choice.id)} className={`relative mx-auto flex rounded-full p-1 transition active:scale-95 ${selected ? "bg-iris-500" : "hover:bg-fog-200 dark:hover:bg-white/10"}`}>
          {group ? <RoomIcon icon={choice.id} size={52} /> : <Avatar avatar={choice.id} size={52} />}
          {selected && <span className="absolute bottom-0 right-0 grid h-5 w-5 place-items-center rounded-full bg-iris-600 text-ink-950 ring-2 ring-white dark:ring-coal-raised"><FiCheck size={12} strokeWidth={3} /></span>}
        </button>;
      })}
    </div>
  </Modal>;
}
