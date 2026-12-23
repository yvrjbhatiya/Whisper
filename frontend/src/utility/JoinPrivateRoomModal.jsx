
import { useState } from "react";
import Modal, { fieldClass, primaryBtn, ghostBtn } from "./Modal";
import { apiFetch } from "../lib/api";
import RoomIcon from "./RoomIcon";

function JoinPrivateRoomModal({ token, onJoin, onClose }) {
  const [inviteId, setInviteId] = useState("");
  const [password, setPassword] = useState("");
  const [room, setRoom] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const isValid = inviteId.length === 8 && (!room || password.length > 0);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!isValid) return;

    if (busy) return;
    setBusy(true); setError("");
    try {
      if (!room) {
        const result = await apiFetch(`/api/rooms/find-private?inviteId=${encodeURIComponent(inviteId)}`, { token });
        setRoom(result.room);
      } else await onJoin(inviteId, password);
    } catch (err) { setError(err.message || "Couldn't continue. Please try again."); }
    finally { setBusy(false); }
  };

  return (
    <Modal
      title="Join private room"
      subtitle="Find the room with its ID, then enter its password."
      onClose={busy ? () => {} : onClose}
    >
      <form onSubmit={handleSubmit} className="w-full space-y-5">
        {/* Room ID */}
        <div className="space-y-2">
          <label
            htmlFor="inviteId"
            className="block text-sm font-semibold text-ink-700 dark:text-neutral-200"
          >
            Room ID
          </label>

          <input
            id="inviteId"
            autoFocus
            required
            disabled={Boolean(room) || busy}
            value={inviteId}
            onChange={(e) =>
              setInviteId(
                e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "")
              )
            }
            maxLength={8}
            placeholder="e.g. A1B2C3D4"
            aria-label="Room ID"
            className={`${fieldClass} h-12 w-full tracking-widest uppercase`}
          />

          <p className="text-xs text-ink-400 dark:text-neutral-500">
            Enter the 8-character invitation ID.
          </p>
        </div>

        {room && <div className="flex items-center gap-3 rounded-xl bg-fog-100 p-3 dark:bg-white/5"><RoomIcon icon={room.icon} size={42} /><div className="min-w-0"><p className="break-words text-sm font-semibold">{room.name}</p>{room.description && <p className="mt-1 break-words text-xs text-ink-500 dark:text-neutral-400">{room.description}</p>}</div></div>}
        {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
        {room && <>
        <div className="space-y-2">
          <label
            htmlFor="roomPassword"
            className="block text-sm font-semibold text-ink-700 dark:text-neutral-200"
          >
            Room password
          </label>

          <input
            id="roomPassword"
            type="password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Enter room password"
            aria-label="Room password"
            className={`${fieldClass} h-12 w-full`}
          />
        </div>
        </>}

        {/* Actions */}
        <div className="flex flex-col-reverse gap-2 border-t border-fog-200 pt-4 dark:border-white/10 sm:flex-row sm:justify-end">
          <button
            type="button"
            disabled={busy}
            onClick={room ? () => { setRoom(null); setPassword(""); setError(""); } : onClose}
            className={`${ghostBtn} w-full sm:w-auto`}
          >
            {room ? "Back" : "Cancel"}
          </button>

          <button
            disabled={!isValid || busy}
            type="submit"
            className={`${primaryBtn} w-full p-2 sm:w-auto disabled:cursor-not-allowed disabled:opacity-50`}
          >
            {busy ? "Please wait…" : room ? "Join room" : "Find room"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export default JoinPrivateRoomModal;
