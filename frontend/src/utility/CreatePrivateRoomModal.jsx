import { useState } from "react";
import GroupPasswordField from "./GroupPasswordField";
import { FiLock } from "react-icons/fi";
import { notify } from "../lib/notify";
import Modal, { fieldClass, primaryBtn, ghostBtn } from "./Modal";

function CreatePrivateRoomModal({ createPrivateRoom, onClose }) {
  const [roomName, setRoomName] = useState("");
  const [password, setPassword] = useState("");

  const submit = (e) => {
    e.preventDefault();
    if (!roomName.trim()) {
      notify.error("Give your group a name to continue.", { title: "Group name missing" });
      return;
    }
    if (password.length < 6) { notify.error("Use at least 6 characters.", { title: "Password too short" }); return; }
    createPrivateRoom(roomName.trim(), true, password);
  };

  return (
    <Modal icon={FiLock} title="New private group" onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <div className="space-y-2"><label htmlFor="create-room-name" className="block text-sm font-semibold">Group name</label><input id="create-room-name" autoFocus maxLength={30} value={roomName} onChange={(e) => setRoomName(e.target.value)} placeholder="Name your group" className={fieldClass} /></div>
        <GroupPasswordField id="create-room-password" value={password} onChange={setPassword} creating />
        <div className="flex gap-2 border-t border-fog-200 pt-4 dark:border-white/10">
          <button type="button" onClick={onClose} className={`${ghostBtn} min-h-11 flex-1 px-4 text-sm`}>Cancel</button>
          <button type="submit" className={`${primaryBtn} min-h-11 flex-[2] px-4 text-sm`}>Create group</button>
        </div>
      </form>
    </Modal>
  );
}

export default CreatePrivateRoomModal;
