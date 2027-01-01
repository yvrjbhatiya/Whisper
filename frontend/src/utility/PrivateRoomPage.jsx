import { maxMembers } from "../mls/roster";
import { requireMls } from "../lib/useMlsDirectory";
import { useActions } from "../lib/useActions";
import { useCallback, useEffect, useRef, useState } from "react";
import EncryptionStatus from "./EncryptionStatus";
import EncryptionRow from "./EncryptionRow";
import {
  FiPlus,
  FiTrash2,
  FiUsers,
  FiBell,
  FiBellOff,
  FiChevronRight,
  FiEdit2,
  FiSearch,
  FiFolder,
  FiSettings,
} from "react-icons/fi";
import { apiFetch } from "../lib/api";
import { notify } from "../lib/notify";
import Avatar from "./Avatar";
import RoomSharedContent from "./RoomSharedContent";
import RoomIcon from "./RoomIcon";
import GroupIdPill from "./GroupIdPill";
import AvatarPicker from "./AvatarPicker";
import Modal, { fieldClass, primaryBtn, ghostBtn } from "./Modal";

function PrivateRoomPage({ onMemberAdded, verificationFor, roomName, token, viewerId, chatRoom, messages, historyRevision, onChanged, onDeleteRoom, onLeaveRoom, onOpenProfile, onMute, onClearChat, onForward, onHideMessage, initialRoom, detailsRevision, loadDetails }) {
  const [tab, setTab] = useState("members");
  const [query, setQuery] = useState("");
  useEffect(() => {
    setTab("members");
    setQuery("");
  }, [roomName]);
  const [room, setRoom] = useState(() => initialRoom || (chatRoom ? { ...chatRoom, members: [], isAdmin: false, isOwner: false, detailsPending: true } : null));
  const [username, setUsername] = useState("");
  const { pending, run } = useActions();
  const busy = pending.has("profile");
  const [error, setError] = useState("");
  const [editingProfile, setEditingProfile] = useState(false);
  const [showAvatarPicker, setShowAvatarPicker] = useState(false);
  const [profileDraft, setProfileDraft] = useState({ displayName: "", description: "" });
  const requestRef = useRef(0);

  const load = useCallback(async (force = false) => {
    const sequence = ++requestRef.current;
    try {
      const details = await loadDetails(roomName, force);
      if (requestRef.current !== sequence) return;
      setRoom(details);
      setError("");
    } catch (error) {
      if (requestRef.current === sequence) setError(error.message || "Couldn't load this group.");
    }
  }, [roomName, loadDetails]);

  useEffect(() => {
    load();
    const request = requestRef;
    return () => { request.current++; };
  }, [load, detailsRevision]);
  useEffect(() => {
    if (!editingProfile) return undefined;
    const close = () => { if (!busy) setEditingProfile(false); };
    window.__whisperCloseRoomEditor = close;
    return () => { if (window.__whisperCloseRoomEditor === close) delete window.__whisperCloseRoomEditor; };
  }, [editingProfile, busy]);

  const setMessaging = (adminsOnly) => run("permission", async () => {
    try {
      await apiFetch(`/api/rooms/${encodeURIComponent(roomName)}/messaging`, { method: "PATCH", token, body: { adminsOnly } });
      setRoom(current => ({ ...current, adminsOnlyMessages: adminsOnly }));
      onChanged?.();
    } catch (error) { notify.fail(error, "Couldn't change messaging permissions."); }
  });
  const saveProfile = async (event) => {
    event.preventDefault();
    return run("profile", async () => {
      try {
        const data = await apiFetch(`/api/rooms/${encodeURIComponent(roomName)}/profile`, { method: "PATCH", token, body: profileDraft });
        setRoom(current => ({ ...current, displayName: data.room.displayName, description: data.room.description }));
        onChanged?.(); setEditingProfile(false);
      } catch (err) { notify.fail(err, "Couldn't update group details."); }
    });
  };
  const selectGroupAvatar = (icon) => run("icon", async () => {
    setShowAvatarPicker(false);
    if (!room.isAdmin || icon === room.icon) return;
    const previousIcon = room.icon;
    setRoom((previous) => previous ? { ...previous, icon } : previous);
    try {
      const data = await apiFetch(`/api/rooms/${encodeURIComponent(roomName)}/profile`, { method: "PATCH", token, body: { icon } });
      setRoom((previous) => previous ? { ...previous, icon: data.room.icon } : previous);
      onChanged?.();
    } catch (error) {
      setRoom((previous) => previous?.icon === icon ? { ...previous, icon: previousIcon } : previous);
      notify.fail(error, "Couldn't update the group avatar.");
    }
  });
  const leave = () => run("leave", () => onLeaveRoom(room.isOwner));

  const addMember = async (event) => {
    event.preventDefault();
    if (!username.trim()) return;
    return run("member", async () => {
      try {
        const result = await apiFetch(`/api/rooms/${encodeURIComponent(roomName)}/members`, {
          method: "POST",
          token,
          body: { username },
        });
        if (result?.memberId && room.isOwner) onMemberAdded?.(roomName,result.memberId,username.trim().toLowerCase());
        setUsername(current => current === username ? "" : current);
        await load(true);
        onChanged?.();
      } catch (error) {
        notify.fail(error, "Couldn't add that member.");
      }
    });
  };

  if (!room)
    return (
      <div className="grid flex-1 place-items-center text-sm text-ink-500 dark:text-neutral-300">
        {error ? <div role="alert" className="space-y-2 text-center"><p>{error}</p><button type="button" onClick={load} className="font-semibold text-iris-600 underline dark:text-iris-300">Try again</button></div> : <span role="status">Loading group…</span>}
      </div>
    );

  const memberCount = room.detailsPending ? room.memberCount : room.members.length;
  const full = requireMls && memberCount >= maxMembers;

  return (
    <div className="scroll-thin min-h-0 min-w-0 flex-1 overflow-y-auto bg-fog-50 page-content text-ink-900 dark:bg-coal dark:text-white">
      <main className="mx-auto w-full max-w-xl page-stack">
        <section className="rounded-2xl border border-fog-200 bg-white card-pad dark:border-white/10 dark:bg-coal-raised">
          <div className="identity-row">
            {room.isAdmin ? <button type="button" aria-label="Choose group avatar" disabled={pending.has("icon")} onClick={() => setShowAvatarPicker(true)} className="identity-avatar rounded-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-iris-500 disabled:opacity-60"><RoomIcon icon={room.icon} size="100%" /></button> : <div className="identity-avatar"><RoomIcon icon={room.icon} size="100%" /></div>}
            <div className="min-w-0 flex-1 space-y-1">
              <h1 className="break-words font-display text-xl font-bold leading-tight tracking-tight sm:text-2xl">
                {room.displayName || room.name}
              </h1>
              <p className="text-sm font-medium text-iris-600 dark:text-iris-300">Private group{memberCount != null && ` · ${memberCount} ${memberCount === 1 ? "member" : "members"}`}</p>
            </div>
            {room.isAdmin && <button type="button" aria-label="Edit group details" title="Edit group details" onClick={() => { setProfileDraft({ displayName: room.displayName || room.name, description: room.description || "" }); setEditingProfile(true); }} className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-fog-100 text-iris-600 transition hover:bg-fog-200 dark:bg-white/5 dark:text-iris-300 dark:hover:bg-white/10"><FiEdit2 size={18} /></button>}
          </div>
          {room.inviteId && <GroupIdPill key={room.inviteId} inviteId={room.inviteId} />}
          <div className="mt-4 border-t border-fog-200 pt-4 dark:border-white/10"><p className="mb-1.5 text-xs font-medium text-ink-500 dark:text-neutral-400">About</p><p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-ink-700 dark:text-neutral-200">{room.description || "No group description yet."}</p></div>
          <div className="mt-4 border-t border-fog-200 pt-3 dark:border-white/10">
            <EncryptionRow chat={verificationFor?.(chatRoom)} fallback={<EncryptionStatus room={chatRoom || room || {name:roomName}} />} />
          </div>
          {error && <p role="alert" className="mt-3 text-xs text-red-500">{error} <button type="button" onClick={load} className="underline">Try again</button></p>}
        </section>

        <nav aria-label="Group sections" className="grid grid-cols-3 gap-1 rounded-2xl border border-fog-200 bg-white p-1.5 dark:border-white/10 dark:bg-coal-raised">
          {[["members", "Members", FiUsers], ["shared", "Shared", FiFolder], ["settings", "Settings", FiSettings]].map(([key, label, Icon]) => (
            <button key={key} type="button" aria-pressed={tab === key} onClick={() => setTab(key)} className={`flex min-h-[44px] min-w-0 items-center justify-center gap-1.5 rounded-xl px-1 py-2 text-xs font-semibold transition sm:text-sm ${tab === key ? "bg-iris-500/10 text-iris-600 dark:text-iris-300" : "text-ink-500 hover:bg-fog-50 dark:text-neutral-400 dark:hover:bg-white/5"}`}>
              <Icon size={16} className="hidden shrink-0 min-[360px]:block" /><span>{label}</span>
            </button>
          ))}
        </nav>
        {tab === "members" && (
        <section className="rounded-2xl border border-fog-200 bg-white card-pad dark:border-white/10 dark:bg-coal-raised">
          <div className="flex items-center gap-2">
            <FiUsers className="text-iris-600 dark:text-iris-300" />
            <h2 className="font-semibold">Members{memberCount != null && ` (${memberCount})`}</h2>
          </div>
          {room.isPrivate && room.isAdmin && (full ? (
            <p className="mt-4 text-sm text-ink-500 dark:text-neutral-400">Group full · {maxMembers} people including the owner</p>
          ) : (
            <form onSubmit={addMember} className="mt-4 flex gap-2">
              <input
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                placeholder="Username to add"
                aria-label="Username to add"
                className="h-11 min-w-0 flex-1 rounded-xl border border-fog-300 bg-fog-50 px-3 text-base outline-none focus:border-iris-500 dark:border-white/15 dark:bg-coal"
              />
              <button
                disabled={pending.has("member") || !username.trim()}
                className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-iris-600 text-ink-950 disabled:opacity-50"
                aria-label="Add member"
              >
                <FiPlus />
              </button>
            </form>
          ))}
          <div className="mt-3 flex items-center gap-2 rounded-xl border border-fog-200 bg-fog-50 px-3 dark:border-white/10 dark:bg-coal">
            <FiSearch className="shrink-0 text-ink-500" />
            <input aria-label="Search members" placeholder="Search members" value={query} onChange={(event) => setQuery(event.target.value)} className="min-w-0 flex-1 bg-transparent py-2.5 text-base outline-none sm:text-sm" />
          </div>
          <ul className="mt-3 divide-y divide-fog-200 dark:divide-white/10">
            {room.members.filter((member) => `${member.displayName || ""} ${member.username || ""}`.toLowerCase().includes(query.trim().toLowerCase().replace(/^@/, ""))).map((member) => {
              const owner = String(member.id) === String(room.ownerId);
              return (
                <li key={member.id} className="py-1.5">
                  <div className="flex min-w-0 items-center gap-2">
                    <button type="button" onClick={() => onOpenProfile?.(member.id, member, room)} className="flex min-w-0 flex-1 items-center gap-3 rounded-xl py-2 text-left hover:bg-fog-50 dark:hover:bg-white/5">
                      <span className="shrink-0"><Avatar name={member.displayName} avatar={member.avatar} size={38} /></span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold">{member.displayName || member.username}</span>
                        <span className="block truncate text-xs text-ink-500 dark:text-neutral-400">@{member.username}{member.muted ? " · Restricted" : ""}</span>
                      </span>
                    </button>
                    {(owner || member.isAdmin) && <span className="shrink-0 rounded-md bg-iris-500/10 px-1.5 py-1 text-[0.625rem] font-semibold text-iris-600 dark:text-iris-300">{owner ? "Owner" : "Admin"}</span>}
                  </div>
                </li>
              );
            })}
          </ul>
          {room.detailsPending ? <p role="status" className="py-6 text-center text-sm text-ink-500 dark:text-neutral-400">{error ? "Members couldn't load." : "Loading members…"}</p> : !room.members.some((member) => `${member.displayName || ""} ${member.username || ""}`.toLowerCase().includes(query.trim().toLowerCase().replace(/^@/, ""))) && <p className="py-6 text-center text-sm text-ink-500 dark:text-neutral-400">No members found.</p>}
          {!room.isAdmin && !room.detailsPending && (
            <p className="mt-4 text-xs text-ink-500 dark:text-neutral-400">
              Only admins can manage members.
            </p>
          )}
        </section>
        )}
        <div hidden={tab !== "shared"}>
        <RoomSharedContent revision={historyRevision} roomName={roomName} messages={messages} token={token} viewerId={viewerId} onForward={onForward} onHide={onHideMessage} />

        </div>
        {tab === "settings" && <div className="space-y-4">
        <section className="space-y-2"><p className="px-1 text-sm text-ink-500 dark:text-neutral-400">Chat settings</p><div className="rounded-2xl border border-fog-200 bg-white p-1.5 dark:border-white/10 dark:bg-coal-raised sm:p-2">
          <label className="flex items-center gap-3 rounded-xl px-2.5 py-2.5 sm:px-3"><span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-fog-100 text-iris-600 dark:bg-white/5 dark:text-iris-300">{chatRoom?.muted ? <FiBellOff size={18} /> : <FiBell size={18} />}</span><span className="min-w-0 flex-1"><span className="block text-sm font-semibold">Notifications</span><span className="block text-xs text-ink-500 dark:text-neutral-400">{chatRoom?.muted ? "Muted" : "On"}</span></span><input type="checkbox" role="switch" aria-label="Group notifications" checked={Boolean(chatRoom && !chatRoom.muted)} disabled={!chatRoom} onChange={() => onMute(chatRoom)} className="peer sr-only" /><span aria-hidden="true" className="relative h-6 w-11 shrink-0 rounded-full bg-fog-200 transition peer-checked:bg-iris-600 peer-focus-visible:ring-2 peer-focus-visible:ring-iris-500 peer-disabled:opacity-50 dark:bg-white/20 after:absolute after:left-0.5 after:top-0.5 after:h-5 after:w-5 after:rounded-full after:bg-white after:shadow after:transition-transform peer-checked:after:translate-x-5" /></label>
          <button type="button" disabled={!chatRoom} onClick={() => onClearChat(chatRoom)} className="flex w-full items-center gap-3 border-t border-fog-200 px-2.5 py-2.5 text-left hover:bg-fog-100 disabled:opacity-50 dark:border-white/10 dark:hover:bg-white/5"><span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-fog-100 text-iris-600 dark:bg-white/5 dark:text-iris-300"><FiTrash2 size={18} /></span><span className="min-w-0 flex-1"><span className="block text-sm font-semibold">Clear chat</span><span className="block text-xs text-ink-500 dark:text-neutral-400">Clear messages for you only.</span></span><FiChevronRight className="shrink-0 text-ink-400" /></button>
        </div></section>
        {room.isAdmin && <label className="flex items-center justify-between gap-3 rounded-2xl border border-fog-200 bg-white p-4 dark:border-white/10 dark:bg-coal-raised"><span className="min-w-0"><span className="block text-sm font-semibold">Only admins can send messages</span><span className="block text-xs text-ink-500 dark:text-neutral-400">Member restrictions still apply when off.</span></span><input type="checkbox" role="switch" checked={Boolean(room.adminsOnlyMessages)} disabled={pending.has("permission")} aria-busy={pending.has("permission")} onChange={(event) => setMessaging(event.target.checked)} className="h-5 w-5 accent-iris-600" /></label>}
        {!room.detailsPending && ((room.isAdmin || room.isOwner) || (!room.isOwner || room.members.length > 1)) && <section className="space-y-2"><p className="px-1 text-sm text-ink-500 dark:text-neutral-400">Group membership</p><div className="overflow-hidden rounded-2xl border border-fog-200 bg-white p-1.5 dark:border-white/10 dark:bg-coal-raised sm:p-2">
          {room.isOwner && <button type="button" onClick={() => onDeleteRoom({ name: room.name, displayName: room.displayName })} className="flex w-full items-center gap-3 border-t border-fog-200 px-2.5 py-2.5 text-left text-red-600 hover:bg-red-500/5 dark:border-white/10 dark:text-red-400"><span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-red-500/10"><FiTrash2 size={18} /></span><span className="min-w-0 flex-1"><span className="block text-sm font-semibold">Delete group</span><span className="block text-xs text-ink-500 dark:text-neutral-400">Permanently delete for everyone</span></span><FiChevronRight className="shrink-0" /></button>}
          {(!room.isOwner || room.members.length > 1) && <button type="button" disabled={pending.size > 0} onClick={leave} className="flex w-full items-center gap-3 border-t border-fog-200 px-2.5 py-2.5 text-left text-red-600 hover:bg-red-500/5 disabled:opacity-50 dark:border-white/10 dark:text-red-400"><span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-red-500/10"><FiUsers size={18} /></span><span className="min-w-0 flex-1"><span className="block text-sm font-semibold">Leave group</span><span className="block text-xs text-ink-500 dark:text-neutral-400">{room.isOwner ? "Ownership will pass to another member" : "Remove the group and your history"}</span></span><FiChevronRight className="shrink-0" /></button>}
        </div></section>}
        </div>}
      </main>

      {editingProfile && <Modal title="Edit group" subtitle="Admins only." onClose={busy ? () => {} : () => setEditingProfile(false)}><form onSubmit={saveProfile} className="space-y-4">
        <div className="space-y-2">
          <label className="block text-sm font-semibold" htmlFor="edit-room-name">Group name</label>
          <input id="edit-room-name" required maxLength={30} disabled={busy} value={profileDraft.displayName} onChange={(event) => setProfileDraft((draft) => ({ ...draft, displayName: event.target.value }))} className={fieldClass} />
        </div>
        <div className="space-y-2">
          <label className="block text-sm font-semibold" htmlFor="edit-room-about">About</label>
          <textarea id="edit-room-about" placeholder="What's this group for?" maxLength={280} disabled={busy} rows={3} value={profileDraft.description} onChange={(event) => setProfileDraft((draft) => ({ ...draft, description: event.target.value }))} className={`${fieldClass} resize-none`} />
        </div>
        <div className="flex justify-end gap-2"><button type="button" disabled={busy} onClick={() => setEditingProfile(false)} className={ghostBtn}>Cancel</button><button type="submit" disabled={busy || !profileDraft.displayName.trim()} className={`${primaryBtn} px-4 py-2`}>{busy ? "Saving…" : "Save"}</button></div>
      </form></Modal>}
      {showAvatarPicker && <AvatarPicker group value={room.icon} onClose={() => setShowAvatarPicker(false)} onSelect={selectGroupAvatar} />}

    </div>
  );
}

export default PrivateRoomPage;
