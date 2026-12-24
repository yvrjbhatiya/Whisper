import { useCallback, useEffect, useState } from "react";
import { FiMessageCircle, FiShield, FiTrash2 } from "react-icons/fi";
import { apiFetch } from "../lib/api";
import { notify } from "../lib/notify";
import { useConfirm } from "../lib/confirmation";
import socket from "../socket";
import Avatar from "./Avatar";

export default function RoomMemberPage({ userId, roomName, viewerId, token, onDirectMessage, onBack, onChanged, compact = false, initialProfile, initialRoom }) {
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
  const changeAdmin = async () => {
    if (busy || !canManage) return;
    setBusy(true);
    try {
      await apiFetch(`/api/rooms/${encodeURIComponent(roomName)}/members/${encodeURIComponent(userId)}/admin`, { method: "PATCH", token, body: { isAdmin: !member.isAdmin } });
      const data = await loadRoom(); setRoom(data); onChanged?.();
      notify.success(member.isAdmin ? "Admin access removed." : "Member is now an admin.");
    } catch (err) { notify.fail(err, "Couldn't update admin access."); }
    finally { setBusy(false); }
  };
  const removeMember = async () => {
    if (busy || !canManage || !(await confirm({ title: "Remove member?", description: `Remove ${profile?.displayName || profile?.username || "this member"}? They can rejoin with the room ID and password.`, confirmLabel: "Remove member" }))) return;
    setBusy(true);
    try {
      await apiFetch(`/api/rooms/${encodeURIComponent(roomName)}/members/${encodeURIComponent(userId)}`, { method: "DELETE", token });
      onChanged?.(); onBack(); notify.success("Member removed from the room.");
    } catch (err) { notify.fail(err, "Couldn't remove this member."); }
    finally { setBusy(false); }
  };

  return <div className={compact ? "min-w-0 text-ink-900 dark:text-white" : "scroll-thin min-h-0 min-w-0 flex-1 overflow-y-auto bg-fog-50 px-3 pt-4 pb-[calc(var(--safe-bottom,0px)+1rem)] text-ink-900 dark:bg-coal dark:text-white sm:px-6 sm:pt-6"}><main className="mx-auto w-full max-w-xl space-y-4">
    {profile && <>
      <section className="rounded-2xl border border-fog-200 bg-white p-4 dark:border-white/10 dark:bg-coal-raised sm:p-5"><div className="flex min-w-0 items-center gap-4"><Avatar avatar={profile.avatar} size={72} /><div className="min-w-0 flex-1"><h2 className="break-words font-display text-xl font-bold sm:text-2xl">{profile.displayName || profile.username || "Member"}</h2>{profile.username && <p className="break-all text-sm font-medium text-iris-600 dark:text-iris-300">@{profile.username}</p>}</div>{!isSelf && member && !profile.isDeleted && profile.username && <button type="button" disabled={busy} onClick={async () => { setBusy(true); try { await onDirectMessage(profile); } catch (err) { notify.fail(err, "Couldn't open a direct message."); } finally { setBusy(false); } }} aria-label={`Message ${profile.displayName || profile.username}`} title="Direct message" className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-iris-600 text-white hover:bg-iris-500 disabled:opacity-50"><FiMessageCircle size={20} /></button>}</div>{profile.bio !== undefined && <div className="mt-4 border-t border-fog-200 pt-4 dark:border-white/10"><p className="mb-1.5 text-xs font-medium text-ink-500 dark:text-neutral-400">About</p><p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-ink-700 dark:text-neutral-200">{profile.bio || "No bio available."}</p></div>}</section>
      {(profileError || roomError) && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{profileError || roomError}</p>}
      {room && !member && <p className="text-sm text-ink-500 dark:text-neutral-400">This person is no longer a member of the room.</p>}
      {canManage && <section className="overflow-hidden rounded-2xl border border-fog-200 bg-white dark:border-white/10 dark:bg-coal-raised"><button type="button" disabled={busy} onClick={changeAdmin} className="flex w-full items-center gap-3 px-4 py-3 text-left text-sm font-semibold hover:bg-fog-100 disabled:opacity-50 dark:hover:bg-white/5"><FiShield size={18} className="text-iris-600 dark:text-iris-300" />{member.isAdmin ? "Remove group admin" : "Make group admin"}</button><button type="button" disabled={busy} onClick={removeMember} className="flex w-full items-center gap-3 border-t border-fog-200 px-4 py-3 text-left text-sm font-semibold text-red-600 hover:bg-red-500/5 disabled:opacity-50 dark:border-white/10 dark:text-red-400"><FiTrash2 size={18} />Remove from group</button></section>}
    </>}
  </main></div>;
}
