import { useCallback, useEffect, useState } from "react";
import {
  FiHash,
  FiLock,
  FiPlus,
  FiShield,
  FiSlash,
  FiTrash2,
  FiUsers,
} from "react-icons/fi";
import { apiFetch } from "../lib/api";
import { notify } from "../lib/notify";
import Avatar from "./Avatar";
import ProfileModal from "./ProfileModal";

function PrivateRoomPage({ roomName, token, viewer, onViewerChange, onOpenChat, onBack, onChanged, onDeleteHistory, onDeleteDirectHistory }) {
  const [room, setRoom] = useState(null);
  const [username, setUsername] = useState("");
  const [busy, setBusy] = useState(false);
  const [viewProfileId, setViewProfileId] = useState(null);

  const load = useCallback(async () => {
    try {
      const data = await apiFetch(
        `/api/rooms/${encodeURIComponent(roomName)}/details`,
        { token },
      );
      setRoom(data.room);
    } catch (error) {
      notify.fail(error, "Couldn't load this room.");
      onBack();
    }
  }, [roomName, token, onBack]);

  useEffect(() => {
    load();
  }, [load]);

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
    try {
      await apiFetch(
        `/api/rooms/${encodeURIComponent(roomName)}/members/${member.id}`,
        { method: "DELETE", token },
      );
      await load();
      onChanged?.();
    } catch (error) {
      notify.fail(error, "Couldn't remove that member.");
    }
  };

  const setAdmin = async (member, isAdmin) => {
    try {
      await apiFetch(
        `/api/rooms/${encodeURIComponent(roomName)}/members/${member.id}/admin`,
        { method: "PATCH", token, body: { isAdmin } },
      );
      await load();
    } catch (error) {
      notify.fail(error, "Couldn't update admin access.");
    }
  };

  const banMember = async (member) => {
    if (!window.confirm(`Ban ${member.displayName} from this public room? They won't be able to rejoin.`)) return;
    try {
      await apiFetch(
        `/api/rooms/${encodeURIComponent(roomName)}/members/${member.id}/ban`,
        { method: "POST", token },
      );
      await load();
      onChanged?.();
      notify.success(`${member.displayName} has been banned.`, { title: "Public room" });
    } catch (error) {
      notify.fail(error, "Couldn't ban that member.");
    }
  };

  if (!room)
    return (
      <div className="grid flex-1 place-items-center text-sm text-ink-500 dark:text-neutral-300">
        Loading room…
      </div>
    );

  const profileMember = viewProfileId
    ? room.members.find((member) => String(member.id) === String(viewProfileId))
    : null;

  return (
    <div className="scroll-thin page-pad flex-1 overflow-y-auto bg-fog-50 p-4 dark:bg-coal sm:p-8">
      <main className="mx-auto max-w-2xl space-y-5">
        <section className="overflow-hidden rounded-2xl border border-fog-300 bg-white shadow-sm dark:border-white/15 dark:bg-coal-raised">
          {/* gradient stays at the top */}
          <div className="h-12 bg-gradient-to-br from-ember-500 to-iris-600" />

          {/* icon on the left, details on the right */}
          <div className="flex items-start gap-4 px-5 py-4">
            <span className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl bg-ember-500/10 text-ember-500 dark:bg-ember-500/15">
              {room.isPrivate ? <FiLock size={26} /> : <FiHash size={26} />}
            </span>

            <div className="min-w-0 flex-1">
              <h1 className="truncate font-display text-2xl font-extrabold leading-tight tracking-tight text-ink-900 dark:text-white">
                {room.name}
              </h1>

              <p className=" text-sm text-ink-600 dark:text-neutral-300 italic">
                {room.description || "No room description yet."}
              </p>

              {room.isPrivate ? (
                <span className="mt-1 inline-flex max-w-full items-center gap-1.5 rounded-full border border-fog-200 bg-fog-50 px-3 py-1 text-xs font-semibold tracking-wide text-ink-600 dark:border-white/10 dark:bg-white/5 dark:text-neutral-300">
                  <span className="text-ink-500 dark:text-neutral-400">ROOM ID -</span>
                  <span className="truncate text-iris-600 dark:text-iris-300">{room.inviteId}</span>
                </span>
              ) : (
                <span className="mt-1 inline-flex rounded-full border border-fog-200 bg-fog-50 px-3 py-1 text-xs font-semibold tracking-wide text-iris-600 dark:border-white/10 dark:bg-white/5 dark:text-iris-300">PUBLIC ROOM</span>
              )}
            </div>
          </div>
        </section>

        {(room.isAdmin || room.isOwner) && <button type="button" onClick={() => onDeleteHistory?.({ name: room.name, displayName: room.name, isDirect: false })} className="flex w-full items-center justify-center gap-2 rounded-xl border border-red-500/30 bg-white px-4 py-3 text-sm font-semibold text-red-600 hover:bg-red-500/10 dark:bg-coal-raised dark:text-red-400"><FiTrash2 size={16} /> Delete room chat history</button>}
        <section className="rounded-2xl border border-fog-300 bg-white p-5 dark:border-white/15 dark:bg-coal-raised">
          <div className="flex items-center gap-2">
            <FiUsers className="text-iris-600 dark:text-iris-300" />
            <h2 className="font-semibold">Members ({room.members.length})</h2>
          </div>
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
                className="flex items-center gap-3 rounded-xl bg-fog-50 px-3 py-2.5 dark:bg-white/5"
              >
                {/* Clicking the avatar / name opens the member's profile */}
                <button
                  type="button"
                  onClick={() => setViewProfileId(member.id)}
                  title="View profile"
                  aria-label={`View ${member.displayName}'s profile`}
                  className="-m-1 flex min-w-0 flex-1 items-center gap-3 rounded-lg p-1 text-left transition hover:bg-fog-100 dark:hover:bg-white/10"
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
                {room.isOwner && member.id !== room.ownerId && (
                  <button
                    type="button"
                    onClick={() => setAdmin(member, !member.isAdmin)}
                    className="rounded-lg px-2 py-1 text-xs font-semibold text-iris-600 hover:bg-iris-500/10 dark:text-iris-300"
                  >
                    {member.isAdmin ? "Remove admin" : "Make admin"}
                  </button>
                )}
                {room.isAdmin && member.id !== room.ownerId && (
                  <>
                    <button
                      type="button"
                      onClick={() => removeMember(member)}
                      className="grid h-8 w-8 place-items-center rounded-lg text-red-500 hover:bg-red-500/10"
                      aria-label={`Remove ${member.displayName}`}
                      title="Remove member"
                    >
                      <FiTrash2 size={15} />
                    </button>
                    {!room.isPrivate && (
                      <button
                        type="button"
                        onClick={() => banMember(member)}
                        className="grid h-8 w-8 place-items-center rounded-lg text-red-600 hover:bg-red-500/10"
                        aria-label={`Ban ${member.displayName}`}
                        title="Ban member"
                      >
                        <FiSlash size={15} />
                      </button>
                    )}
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

      {viewProfileId && (
        <ProfileModal
          userId={viewProfileId}
          token={token}
          cached={profileMember}
          viewer={viewer}
          onViewerChange={onViewerChange}
          onDeleteHistory={(id) => { setViewProfileId(null); onDeleteDirectHistory?.(id); }}
          onClose={() => setViewProfileId(null)}
        />
      )}
    </div>
  );
}

export default PrivateRoomPage;
