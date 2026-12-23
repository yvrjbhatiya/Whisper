import { useCallback, useEffect, useState } from "react";
import {
  FiPlus,
  FiShield,
  FiTrash2,
  FiUsers,
  FiBell,
  FiBellOff,
  FiChevronRight,
  FiEdit2,
} from "react-icons/fi";
import { apiFetch } from "../lib/api";
import { notify } from "../lib/notify";
import Avatar from "./Avatar";
import RoomSharedContent from "./RoomSharedContent";
import RoomIcon, { ROOM_ICONS } from "./RoomIcon";
import Modal, { fieldClass, primaryBtn, ghostBtn } from "./Modal";
import socket from "../socket";

function PrivateRoomPage({ roomName, token, viewerId, chatRoom, messages, loadingMessages, onChanged, onDeleteHistory, onDeleteRoom, onLeaveRoom, onOpenProfile, onMute, onClearChat, onDeleteChat, onForward, onHideMessage }) {
  const [room, setRoom] = useState(null);
  const [username, setUsername] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [editingProfile, setEditingProfile] = useState(false);
  const [profileDraft, setProfileDraft] = useState({ displayName: "", description: "", icon: "users" });

  const load = useCallback(async () => {
    try {
      const data = await apiFetch(
        `/api/rooms/${encodeURIComponent(roomName)}/details`,
        { token },
      );
      setRoom(data.room);
      setError("");
    } catch (error) {
      setError(error.message || "Couldn't load this room.");
    }
  }, [roomName, token]);

  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => {
    const refresh = (event) => { if (event?.room === roomName) load(); };
    socket.on("roomPermissionsUpdated", refresh);
    return () => socket.off("roomPermissionsUpdated", refresh);
  }, [load, roomName]);
  useEffect(() => {
    if (!editingProfile) return undefined;
    const close = () => { if (!busy) setEditingProfile(false); };
    window.__whisperCloseRoomEditor = close;
    return () => { if (window.__whisperCloseRoomEditor === close) delete window.__whisperCloseRoomEditor; };
  }, [editingProfile, busy]);

  const setMessaging = async (member, muted) => {
    if (busy) return;
    setBusy(true);
    try {
      const path = member ? `/api/rooms/${encodeURIComponent(roomName)}/members/${encodeURIComponent(member.id)}/messaging` : `/api/rooms/${encodeURIComponent(roomName)}/messaging`;
      await apiFetch(path, { method: "PATCH", token, body: member ? { muted } : { adminsOnly: muted } });
      await load(); onChanged?.();
    } catch (error) { notify.fail(error, "Couldn't change messaging permissions."); }
    finally { setBusy(false); }
  };
  const saveProfile = async (event) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      await apiFetch(`/api/rooms/${encodeURIComponent(roomName)}/profile`, { method: "PATCH", token, body: profileDraft });
      await load(); onChanged?.(); setEditingProfile(false);
      notify.success("Room details updated.");
    } catch (err) { notify.fail(err, "Couldn't update room details."); }
    finally { setBusy(false); }
  };
  const leave = async () => {
    if (busy) return;
    setBusy(true);
    try { await onLeaveRoom(room.isOwner); } finally { setBusy(false); }
  };

  const addMember = async (event) => {
    event.preventDefault();
    if (!username.trim()) return;
    setBusy(true);
    try {
      await apiFetch(`/api/rooms/${encodeURIComponent(roomName)}/members`, {
        method: "POST",
        token,
        body: { username },
      });
      setUsername("");
      await load();
      onChanged?.();
      notify.success("Member added.", { title: "Private room" });
    } catch (error) {
      notify.fail(error, "Couldn't add that member.");
    } finally {
      setBusy(false);
    }
  };

  const removeMember = async (member) => {
    if (busy || !window.confirm(`Remove ${member.displayName || member.username} from this room?`)) return;
    setBusy(true);
    try {
      await apiFetch(
        `/api/rooms/${encodeURIComponent(roomName)}/members/${member.id}`,
        { method: "DELETE", token },
      );
      await load();
      onChanged?.();
    } catch (error) {
      notify.fail(error, "Couldn't remove that member.");
    } finally { setBusy(false); }
  };

  const setAdmin = async (member, isAdmin) => {
    if (busy) return;
    setBusy(true);
    try {
      await apiFetch(
        `/api/rooms/${encodeURIComponent(roomName)}/members/${member.id}/admin`,
        { method: "PATCH", token, body: { isAdmin } },
      );
      await load();
    } catch (error) {
      notify.fail(error, "Couldn't update admin access.");
    } finally { setBusy(false); }
  };

  if (!room)
    return (
      <div className="grid flex-1 place-items-center text-sm text-ink-500 dark:text-neutral-300">
        {error ? <div role="alert" className="space-y-2 text-center"><p>{error}</p><button type="button" onClick={load} className="font-semibold text-iris-600 underline dark:text-iris-300">Try again</button></div> : <span role="status">Loading room…</span>}
      </div>
    );

  return (
    <div className="scroll-thin min-h-0 min-w-0 flex-1 overflow-y-auto bg-fog-50 px-3 pt-4 pb-[calc(var(--safe-bottom,0px)+1rem)] text-ink-900 dark:bg-coal dark:text-white sm:px-6 sm:pt-6">
      <main className="mx-auto w-full max-w-xl space-y-4 sm:space-y-5">
        <section className="rounded-2xl border border-fog-200 bg-white p-4 dark:border-white/10 dark:bg-coal-raised sm:p-5">
          <div className="flex min-w-0 items-center gap-4">
            <RoomIcon icon={room.icon} size={72} />
            <div className="min-w-0 flex-1 space-y-1">
              <h1 className="break-words font-display text-xl font-bold tracking-tight sm:text-2xl">
                {room.displayName || room.name}
              </h1>
              <p className="text-sm font-medium text-iris-600 dark:text-iris-300">Private room · {room.members.length} {room.members.length === 1 ? "member" : "members"}</p>
              {room.inviteId && <p className="break-all text-xs text-ink-500 dark:text-neutral-400">Room ID: {room.inviteId}</p>}
            </div>
            {room.isAdmin && <button type="button" aria-label="Edit room details" title="Edit room details" onClick={() => { setProfileDraft({ displayName: room.displayName || room.name, description: room.description || "", icon: room.icon || "users" }); setEditingProfile(true); }} className="grid h-10 w-10 shrink-0 place-items-center rounded-xl text-iris-600 hover:bg-fog-100 dark:text-iris-300 dark:hover:bg-white/5"><FiEdit2 size={18} /></button>}
          </div>
          <div className="mt-4 border-t border-fog-200 pt-4 dark:border-white/10"><p className="mb-1.5 text-xs font-medium text-ink-500 dark:text-neutral-400">About this room</p><p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-ink-700 dark:text-neutral-200">{room.description || "No room description yet."}</p></div>
          {error && <p role="alert" className="mt-3 text-xs text-red-500">{error} <button type="button" onClick={load} className="underline">Try again</button></p>}
        </section>

        <RoomSharedContent roomName={roomName} messages={messages} loading={loadingMessages} token={token} viewerId={viewerId} onForward={onForward} onHide={onHideMessage} />

        <section className="space-y-2"><p className="px-1 text-sm text-ink-500 dark:text-neutral-400">Manage your conversation and notifications.</p><div className="rounded-2xl border border-fog-200 bg-white p-1.5 dark:border-white/10 dark:bg-coal-raised sm:p-2">
          <label className="flex items-center gap-3 rounded-xl px-2.5 py-2.5 sm:px-3"><span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-fog-100 text-iris-600 dark:bg-white/5 dark:text-iris-300">{chatRoom?.muted ? <FiBellOff size={18} /> : <FiBell size={18} />}</span><span className="min-w-0 flex-1"><span className="block text-sm font-semibold">Notifications</span><span className="block text-xs text-ink-500 dark:text-neutral-400">{chatRoom?.muted ? "Muted" : "On"}</span></span><input type="checkbox" role="switch" aria-label="Room notifications" checked={Boolean(chatRoom && !chatRoom.muted)} disabled={!chatRoom} onChange={() => onMute(chatRoom)} className="peer sr-only" /><span aria-hidden="true" className="relative h-6 w-11 shrink-0 rounded-full bg-fog-200 transition peer-checked:bg-iris-600 peer-focus-visible:ring-2 peer-focus-visible:ring-iris-500 peer-disabled:opacity-50 dark:bg-white/20 after:absolute after:left-0.5 after:top-0.5 after:h-5 after:w-5 after:rounded-full after:bg-white after:shadow after:transition-transform peer-checked:after:translate-x-5" /></label>
          {[{ label: "Clear chat", description: "Clear messages for you, keeping the room in your list.", action: onClearChat }, { label: "Delete chat", description: "Remove this chat from your list for you.", action: onDeleteChat }].map((item) => <button key={item.label} type="button" disabled={!chatRoom} onClick={() => item.action(chatRoom)} className="flex w-full items-center gap-3 border-t border-fog-200 px-2.5 py-2.5 text-left hover:bg-fog-100 disabled:opacity-50 dark:border-white/10 dark:hover:bg-white/5"><span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-fog-100 text-iris-600 dark:bg-white/5 dark:text-iris-300"><FiTrash2 size={18} /></span><span className="min-w-0 flex-1"><span className="block text-sm font-semibold">{item.label}</span><span className="block text-xs text-ink-500 dark:text-neutral-400">{item.description}</span></span><FiChevronRight className="shrink-0 text-ink-400" /></button>)}
          {(room.isAdmin || room.isOwner) && <button type="button" onClick={() => onDeleteHistory?.({ name: room.name, displayName: room.displayName || room.name, isDirect: false })} className="flex w-full items-center gap-3 border-t border-fog-200 px-2.5 py-2.5 text-left text-red-600 hover:bg-red-500/5 dark:border-white/10 dark:text-red-400"><span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-red-500/10"><FiTrash2 size={18} /></span><span className="min-w-0 flex-1"><span className="block text-sm font-semibold">Delete room history for everyone</span><span className="block text-xs text-ink-500 dark:text-neutral-400">Admin action</span></span><FiChevronRight className="shrink-0" /></button>}
          {room.isOwner && <button type="button" onClick={() => onDeleteRoom({ name: room.name, displayName: room.displayName })} className="flex w-full items-center gap-3 border-t border-fog-200 px-2.5 py-2.5 text-left text-red-600 hover:bg-red-500/5 dark:border-white/10 dark:text-red-400"><span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-red-500/10"><FiTrash2 size={18} /></span><span className="min-w-0 flex-1"><span className="block text-sm font-semibold">Delete room</span><span className="block text-xs text-ink-500 dark:text-neutral-400">Permanently delete the room for all members</span></span><FiChevronRight className="shrink-0" /></button>}
          {(!room.isOwner || room.members.length > 1) && <button type="button" disabled={busy} onClick={leave} className="flex w-full items-center gap-3 border-t border-fog-200 px-2.5 py-2.5 text-left text-red-600 hover:bg-red-500/5 disabled:opacity-50 dark:border-white/10 dark:text-red-400"><span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-red-500/10"><FiUsers size={18} /></span><span className="min-w-0 flex-1"><span className="block text-sm font-semibold">Leave room</span><span className="block text-xs text-ink-500 dark:text-neutral-400">{room.isOwner ? "Ownership will pass to another member" : "Remove the room and its history from your view"}</span></span><FiChevronRight className="shrink-0" /></button>}
        </div></section>
        <section className="rounded-2xl border border-fog-200 bg-white p-4 dark:border-white/10 dark:bg-coal-raised sm:p-5">
          <div className="flex items-center gap-2">
            <FiUsers className="text-iris-600 dark:text-iris-300" />
            <h2 className="font-semibold">Members ({room.members.length})</h2>
          </div>
          {room.isAdmin && <label className="mt-4 flex items-center justify-between gap-3 rounded-xl bg-fog-50 p-3 dark:bg-white/5"><span className="min-w-0"><span className="block text-sm font-semibold">Only admins can send messages</span><span className="block text-xs text-ink-500 dark:text-neutral-400">When off, members can send unless individually restricted.</span></span><input type="checkbox" role="switch" checked={Boolean(room.adminsOnlyMessages)} disabled={busy} onChange={(event) => setMessaging(null, event.target.checked)} className="h-5 w-5 accent-iris-600" /></label>}
          {room.isPrivate && room.isAdmin && (
            <form onSubmit={addMember} className="mt-4 flex gap-2">
              <input
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                placeholder="Username to add"
                aria-label="Username to add"
                className="min-w-0 flex-1 rounded-xl border border-fog-300 bg-fog-50 px-3 py-2.5 text-sm outline-none focus:border-iris-500 dark:border-white/15 dark:bg-coal"
              />
              <button
                disabled={busy || !username.trim()}
                className="grid h-10 w-10 place-items-center rounded-xl bg-iris-600 text-white disabled:opacity-50"
                aria-label="Add member"
              >
                <FiPlus />
              </button>
            </form>
          )}
          <ul className="mt-4 space-y-2">
            {room.members.map((member) => (
              <li
                key={member.id}
                className="flex flex-wrap items-center gap-2 rounded-xl bg-fog-50 px-3 py-2.5 dark:bg-white/5 sm:gap-3"
              >
                {/* Clicking the avatar / name opens the member's profile */}
                <button
                  type="button"
                  onClick={() => onOpenProfile?.(member.id)}
                  title="View profile"
                  aria-label={`View ${member.displayName}'s profile`}
                  className="-m-1 flex min-w-[150px] flex-1 items-center gap-3 rounded-lg p-1 text-left transition hover:bg-fog-100 dark:hover:bg-white/10"
                >
                  <Avatar
                    name={member.displayName}
                    avatar={member.avatar}
                    size={36}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold capitalize">
                      {member.displayName}
                    </span>
                    <span className="block truncate text-xs text-ink-500 dark:text-neutral-400">
                      @{member.username}
                    </span>
                  </span>
                </button>
                {member.isAdmin && (
                  <span
                    title="Room admin"
                    className="flex items-center gap-1 rounded-lg bg-iris-500/10 px-2 py-1 text-xs font-semibold text-iris-600 dark:text-iris-300"
                  >
                    <FiShield size={13} /> Admin
                  </span>
                )}
                {room.isAdmin && !member.isAdmin && <button type="button" disabled={busy} onClick={() => setMessaging(member, !member.muted)} className="rounded-lg px-2 py-1 text-xs font-semibold text-iris-600 hover:bg-iris-500/10 disabled:opacity-50 dark:text-iris-300">{member.muted ? "Allow messages" : "Restrict messages"}</button>}
                {room.isAdmin && member.id !== room.ownerId && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setAdmin(member, !member.isAdmin)}
                    className="rounded-lg px-2 py-1 text-xs font-semibold text-iris-600 hover:bg-iris-500/10 disabled:opacity-50 dark:text-iris-300"
                  >
                    {member.isAdmin ? "Remove admin" : "Make admin"}
                  </button>
                )}
                {room.isAdmin && member.id !== room.ownerId && (
                  <>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => removeMember(member)}
                      className="grid h-8 w-8 place-items-center rounded-lg text-red-500 hover:bg-red-500/10 disabled:opacity-50"
                      aria-label={`Remove ${member.displayName}`}
                      title="Remove member"
                    >
                      <FiTrash2 size={15} />
                    </button>
                  </>
                )}
              </li>
            ))}
          </ul>
          {!room.isAdmin && (
            <p className="mt-4 text-xs text-ink-500 dark:text-neutral-400">
              Only room admins can manage members.
            </p>
          )}
        </section>
      </main>

      {editingProfile && <Modal title="Edit room" subtitle="Only room admins can change these details." onClose={busy ? () => {} : () => setEditingProfile(false)}><form onSubmit={saveProfile} className="space-y-4">
        <label className="block text-sm font-semibold" htmlFor="edit-room-name">Room name</label><input id="edit-room-name" required maxLength={30} disabled={busy} value={profileDraft.displayName} onChange={(event) => setProfileDraft((draft) => ({ ...draft, displayName: event.target.value }))} className={fieldClass} />
        <label className="block text-sm font-semibold" htmlFor="edit-room-about">About</label><textarea id="edit-room-about" maxLength={280} disabled={busy} rows={3} value={profileDraft.description} onChange={(event) => setProfileDraft((draft) => ({ ...draft, description: event.target.value }))} className={`${fieldClass} resize-none`} />
        <fieldset><legend className="mb-2 text-sm font-semibold">Room icon</legend><div className="grid grid-cols-4 gap-2 sm:grid-cols-6">{ROOM_ICONS.map((choice) => <label key={choice.id} className={`flex cursor-pointer flex-col items-center gap-1 rounded-xl p-2 text-center text-[10px] ${profileDraft.icon === choice.id ? "bg-iris-500/10 ring-2 ring-iris-500" : "hover:bg-fog-100 dark:hover:bg-white/5"}`}><input type="radio" name="room-icon" value={choice.id} checked={profileDraft.icon === choice.id} disabled={busy} onChange={() => setProfileDraft((draft) => ({ ...draft, icon: choice.id }))} className="sr-only" /><RoomIcon icon={choice.id} size={38} /><span>{choice.label}</span></label>)}</div></fieldset>
        <div className="flex justify-end gap-2"><button type="button" disabled={busy} onClick={() => setEditingProfile(false)} className={ghostBtn}>Cancel</button><button type="submit" disabled={busy || !profileDraft.displayName.trim()} className={`${primaryBtn} px-4 py-2`}>{busy ? "Saving…" : "Save"}</button></div>
      </form></Modal>}

    </div>
  );
}

export default PrivateRoomPage;
