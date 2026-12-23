import { useState } from "react";
import { FiLock } from "react-icons/fi";
import { notify } from "../lib/notify";
import Modal, { fieldClass, primaryBtn, ghostBtn } from "./Modal";

function CreatePrivateRoomModal({ createPrivateRoom, onClose }) {
  const [roomName, setRoomName] = useState("");
  const [password, setPassword] = useState("");
  const [description, setDescription] = useState("");

  const submit = (e) => {
    e.preventDefault();
    if (!roomName.trim()) {
      notify.error("Give your room a name to continue.", { title: "Room name missing" });
      return;
    }
    if (password.length < 6) { notify.error("Use at least 6 characters.", { title: "Password too short" }); return; }
    createPrivateRoom(roomName.trim(), true, password, description.trim());
  };

  return (
    <Modal icon={FiLock} title="New private room" subtitle="Create a space for your group." onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <div className="space-y-2"><label htmlFor="create-room-name" className="block text-sm font-semibold">Room name</label><input id="create-room-name" autoFocus maxLength={30} value={roomName} onChange={(e) => setRoomName(e.target.value)} placeholder="Name your room" className={fieldClass} /></div>
        <div className="space-y-2"><label htmlFor="create-room-description" className="block text-sm font-semibold">About <span className="font-normal text-ink-500 dark:text-neutral-400">(optional)</span></label><textarea id="create-room-description" maxLength={280} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What's this room for?" rows={2} className={`${fieldClass} resize-none`} /></div>
        <div className="space-y-2"><label htmlFor="create-room-password" className="block text-sm font-semibold">Room password</label><input id="create-room-password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} minLength={6} placeholder="At least 6 characters" className={fieldClass} /></div>
        <div className="flex gap-2 border-t border-fog-200 pt-4 dark:border-white/10">
          <button type="button" onClick={onClose} className={`${ghostBtn} min-h-11 flex-1 px-4 text-sm`}>Cancel</button>
          <button type="submit" className={`${primaryBtn} min-h-11 flex-[2] px-4 text-sm`}>Create room</button>
        </div>
      </form>
    </Modal>
  );
}

export default CreatePrivateRoomModal;
