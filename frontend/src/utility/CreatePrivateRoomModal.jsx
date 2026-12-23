import { useState } from "react";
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
    <Modal title="New private room" subtitle="Share the room ID and password only with people you want to invite." onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <input autoFocus maxLength={30} value={roomName} onChange={(e) => setRoomName(e.target.value)} placeholder="Room name" aria-label="Room name" className={fieldClass} />
        <textarea maxLength={280} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="About this room (optional)" aria-label="About this room" rows={3} className={`${fieldClass} resize-none`} />
        <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} minLength={6} placeholder="Private-room password" aria-label="Private-room password" className={fieldClass} />
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className={ghostBtn}>Cancel</button>
          <button type="submit" className={primaryBtn}>Create room</button>
        </div>
      </form>
    </Modal>
  );
}

export default CreatePrivateRoomModal;
