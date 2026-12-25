import { useCallback, useEffect, useState } from "react";
import { FiBellOff, FiChevronRight, FiMessageCircle, FiShield, FiTrash2 } from "react-icons/fi";
import { apiFetch } from "../lib/api";
import { notify } from "../lib/notify";
import { useConfirm } from "../lib/confirmation";
import socket from "../socket";
import Avatar from "./Avatar";

export default function RoomMemberPage({ userId, roomName, viewerId, token, onDirectMessage, onBack, onChanged, compact = false, initialProfile, initialRoom, initialViewerAdmin = false }) {
  const confirm = useConfirm();
  const [profile, setProfile] = useState(initialProfile || { id: userId });
  const [room, setRoom] = useState(initialRoom || null);
  const [profileError, setProfileError] = useState("");
  const [roomError, setRoomError] = useState("");
  const [busy, setBusy] = useState(false);

  const loadRoom = useCallback(async () => {
    const data = await apiFetch(`/api/rooms/${encodeURIComponent(roomName)}/details`, { token });
    return data.room;
  }, [roomName, token]);

  useEffect(() => {
    let active = true;
    const refreshRoom = () => loadRoom().then((data) => { if (active) { setRoom(data); setRoomError(""); } }).catch((err) => { if (active) setRoomError(err.message || "Couldn't load group permissions."); });
    apiFetch(`/api/users/profile/${encodeURIComponent(userId)}`, { token }).then((data) => { if (active) { setProfile(data.profile); setProfileError(""); } }).catch((err) => { if (active) setProfileError(err.message || "Couldn't load member details."); });
    refreshRoom();
    const onRoomChange = (event) => { if (event?.room === roomName) refreshRoom(); };
    socket.on("roomPermissionsUpdated", onRoomChange);
    return () => { active = false; socket.off("roomPermissionsUpdated", onRoomChange); };
  }, [loadRoom, roomName, token, userId]);

  const member = room?.members?.find((item) => String(item.id) === String(userId));
  const isSelf = String(viewerId) === String(userId);
  const canManage = Boolean(room?.isAdmin && member && !isSelf && String(member.id) !== String(room.ownerId));
  const showPendingActions = !room && initialViewerAdmin && !isSelf;
  const canRestrict = canManage && !member.isAdmin && typeof member.muted === "boolean";
  const changeAdmin = async () => {
    if (busy || !canManage) return;
    setBusy(true);
    try {
      await apiFetch(`/api/rooms/${encodeURIComponent(roomName)}/members/${encodeURIComponent(userId)}/admin`, { method: "PATCH", token, body: { isAdmin: !member.isAdmin } });
      const data = await loadRoom(); setRoom(data); onChanged?.();
    } catch (err) { notify.fail(err, "Couldn't update admin access."); }
    finally { setBusy(false); }
  };
  const removeMember = async () => {
    if (busy || !canManage || !(await confirm({ title: "Remove member?", description: `Remove ${profile?.displayName || profile?.username || "this member"}? They can rejoin with the group ID and password.`, confirmLabel: "Remove member" }))) return;
    setBusy(true);
    try {
      await apiFetch(`/api/rooms/${encodeURIComponent(roomName)}/members/${encodeURIComponent(userId)}`, { method: "DELETE", token });
      onChanged?.(); onBack();
    } catch (err) { notify.fail(err, "Couldn't remove this member."); }
    finally { setBusy(false); }
  };
  const changeMessaging = async () => {
    if (busy || !canRestrict) return;
    const muted = !member.muted;
    setBusy(true);
    try {
      await apiFetch(`/api/rooms/${encodeURIComponent(roomName)}/members/${encodeURIComponent(userId)}/messaging`, { method: "PATCH", token, body: { muted } });
      setRoom((previous) => previous ? { ...previous, members: previous.members.map((item) => String(item.id) === String(userId) ? { ...item, muted } : item) } : previous);
      onChanged?.();
    } catch (err) { notify.fail(err, "Couldn't change messaging permissions."); }
    finally { setBusy(false); }
  };

  return <div className={compact ? "min-w-0 text-ink-900 dark:text-white" : "scroll-thin min-h-0 min-w-0 flex-1 overflow-y-auto bg-fog-50 page-content text-ink-900 dark:bg-coal dark:text-white"}><main className="mx-auto w-full max-w-xl page-stack">
    <section className="rounded-2xl bg-fog-50 card-pad dark:bg-white/[0.04]">
      <div className="identity-row">
        <span className="identity-avatar"><Avatar avatar={profile.avatar} size="100%" /></span>
        <div className="min-w-0 flex-1"><h2 className="break-words font-display text-lg font-bold leading-tight sm:text-xl">{profile.displayName || profile.username || "Member"}</h2>{profile.username && <p className="mt-1 truncate text-sm font-medium text-iris-600 dark:text-iris-300">@{profile.username}</p>}</div>
        {!isSelf && member && !profile.isDeleted && profile.username && <button type="button" disabled={busy} onClick={async () => { setBusy(true); try { await onDirectMessage(profile); } catch (err) { notify.fail(err, "Couldn't open a direct message."); } finally { setBusy(false); } }} aria-label={`Message ${profile.displayName || profile.username}`} title="Direct message" className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-iris-600 text-ink-950 transition hover:bg-iris-500 disabled:opacity-50"><FiMessageCircle size={20} /></button>}
      </div>
      <div className="mt-4 border-t border-fog-200 pt-3 dark:border-white/10"><p className="mb-1 text-xs font-medium text-ink-500 dark:text-neutral-400">About</p><p className="min-h-5 whitespace-pre-wrap break-words text-sm leading-relaxed text-ink-700 dark:text-neutral-200">{profile.bio === undefined ? "" : profile.bio || "No bio available."}</p></div>
    </section>
    {(profileError || roomError) && <p role="alert" className="px-1 text-sm text-red-600 dark:text-red-400">{profileError || roomError}</p>}
    {room && !member && <p className="px-1 text-sm text-ink-500 dark:text-neutral-400">This person is no longer a member of the group.</p>}
    {(canManage || showPendingActions) && <section aria-label="Group member actions" aria-busy={showPendingActions} className="overflow-hidden rounded-2xl border border-fog-200 dark:border-white/10">
      <button type="button" disabled={busy || !canManage} onClick={changeAdmin} className="flex min-h-14 w-full items-center gap-3 px-4 py-2.5 text-left text-sm font-semibold transition hover:bg-fog-100 disabled:opacity-60 dark:hover:bg-white/5"><span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-iris-500/10 text-iris-600 dark:text-iris-300"><FiShield size={18} /></span><span className="min-w-0 flex-1">{!member ? "Manage group admin" : member.isAdmin ? "Remove group admin" : "Make group admin"}</span><FiChevronRight className="shrink-0 text-ink-400" /></button>
      {canRestrict && <button type="button" disabled={busy} onClick={changeMessaging} className="flex min-h-14 w-full items-center gap-3 border-t border-fog-200 px-4 py-2.5 text-left text-sm font-semibold transition hover:bg-fog-100 disabled:opacity-60 dark:border-white/10 dark:hover:bg-white/5"><span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-iris-500/10 text-iris-600 dark:text-iris-300"><FiBellOff size={18} /></span><span className="min-w-0 flex-1">{member.muted ? "Allow messages" : "Restrict messages"}</span><FiChevronRight className="shrink-0 text-ink-400" /></button>}
      <button type="button" disabled={busy || !canManage} onClick={removeMember} className="flex min-h-14 w-full items-center gap-3 border-t border-fog-200 px-4 py-2.5 text-left text-sm font-semibold text-red-600 transition hover:bg-red-500/5 disabled:opacity-60 dark:border-white/10 dark:text-red-400"><span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-red-500/10"><FiTrash2 size={18} /></span><span className="min-w-0 flex-1">Remove from group</span><FiChevronRight className="shrink-0" /></button>
    </section>}
  </main></div>;
}
