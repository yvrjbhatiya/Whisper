import {
  FiLock,
  FiHash,
  FiX,
  FiSearch,
  FiTrash2,
  FiMessageCircle,
  FiLogIn,
  FiEdit,
  FiBell,
  FiBellOff,
  FiArchive,
} from "react-icons/fi";
import { useEffect, useMemo, useRef, useState } from "react";
import Avatar from "./Avatar";
import { apiFetch } from "../lib/api";

const FILTERS = [
  { id: "direct", label: "Direct", icon: FiMessageCircle },
  { id: "private", label: "Private", icon: FiLock },
  { id: "public", label: "Public", icon: FiHash },
  { id: "archived", label: "Archived", icon: FiArchive },
];

const inFilter = (room, id) =>
  id === "archived" ? Boolean(room.archived) : room.archived ? false : id === "direct"
    ? room.isDirect
    : id === "private"
      ? room.isPrivate && !room.isDirect
      : !room.isPrivate && !room.isDirect;

function Sidebar({
  rooms = [],
  token,
  currentRoom,
  joinRoom,
  createPublicRoom,
  createPrivateRoom,
  joinPrivateRoom,
  startDirectMessage,
  searchDirectMessage,
  deleteRoom,
  clearHistory,
  updatePreferences,
  presence = {},
  onClose,
  mobile,
}) {
  const [query, setQuery] = useState("");
  const [activeFilter, setActiveFilter] = useState("direct");
  const [people, setPeople] = useState([]);
  const [messageResults, setMessageResults] = useState([]);
  const [searchError, setSearchError] = useState(false);
  const longPress = useRef({ timer: null, fired: false });

  const beginLongPress = (room) => () => {
    longPress.current.fired = false;
    longPress.current.timer = setTimeout(() => {
      longPress.current.fired = true;
      clearHistory?.(room);
    }, 550);
  };
  const endLongPress = () => clearTimeout(longPress.current.timer);

  const trimmedQuery = query.trim().toLowerCase().replace(/^@/, "");
  const hasQuery = trimmedQuery.length > 0;

  useEffect(() => {
    if (!hasQuery || !token) { setPeople([]); setMessageResults([]); setSearchError(false); return undefined; }
    let cancelled = false;
    setPeople([]);
    setMessageResults([]);
    const timer = setTimeout(() => {
      apiFetch(`/api/users/search?q=${encodeURIComponent(trimmedQuery)}`, { token })
        .then((data) => { if (!cancelled) setPeople(data.users || []); })
        .catch(() => { if (!cancelled) setSearchError(true); });
      apiFetch(`/api/messages/search?q=${encodeURIComponent(query.trim())}`, { token })
        .then((data) => { if (!cancelled) setMessageResults(data.messages || []); })
        .catch(() => { if (!cancelled) setSearchError(true); });
    }, 300);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [trimmedQuery, query, hasQuery, token]);

  // Every action is one tap away - no menu to open first.
  const run = (action) => () => {
    action?.();
    onClose?.();
  };

  const quickActions = [
    { label: "New message", Icon: FiEdit, tint: "bg-iris-500/10 text-iris-600 dark:text-iris-300", onClick: run(startDirectMessage) },
    { label: "Public room", Icon: FiHash, tint: "bg-sky-500/10 text-sky-600 dark:text-sky-300", onClick: run(createPublicRoom) },
    { label: "Private room", Icon: FiLock, tint: "bg-ember-500/10 text-ember-500", onClick: run(createPrivateRoom) },
    { label: "Join with ID", Icon: FiLogIn, tint: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-300", onClick: run(joinPrivateRoom) },
  ];

  const counts = useMemo(
    () =>
      Object.fromEntries(
        FILTERS.map(({ id }) => {
          const list = rooms.filter((room) => inFilter(room, id));
          return [id, { total: list.length, unread: list.reduce((sum, room) => sum + (room.unreadCount || 0), 0) }];
        })
      ),
    [rooms]
  );

  const filteredRooms = useMemo(() => {
    return rooms.filter((room) => {
      const text = `${room.displayName || ""} ${room.name || ""} ${room.peerUsername || ""} ${room.inviteId || ""}`.toLowerCase();
      if (hasQuery) return text.includes(trimmedQuery);
      return inFilter(room, activeFilter);
    });
  }, [rooms, trimmedQuery, hasQuery, activeFilter]);

  const renderRow = (room) => {
    const active = room.name === currentRoom;
    const Icon = room.isDirect ? FiMessageCircle : room.isPrivate ? FiLock : FiHash;
    const online = room.isDirect && room.peerId ? presence[String(room.peerId)] : false;

    return (
      <li key={room.name} className="group flex items-center gap-2">
        <button
          type="button"
          onClick={() => {
            if (!longPress.current.fired) joinRoom(room);
          }}
          onPointerDown={beginLongPress(room)}
          onPointerUp={endLongPress}
          onPointerLeave={endLongPress}
          onPointerCancel={endLongPress}
          aria-current={active ? "page" : undefined}
          className={`flex min-w-0 flex-1 items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition-all duration-200 ${
            active
              ? "bg-iris-600 text-white"
              : "bg-fog-100 text-ink-700 hover:bg-fog-200 dark:bg-coal-raised dark:text-neutral-100 dark:hover:bg-white/10"
          }`}
        >
          {room.isDirect ? (
            <span className="flex shrink-0 items-center">
              <Avatar
                name={room.peerUsername || room.displayName}
                avatar={room.peerAvatar}
                size={28}
                className={online ? `ring-[3px] ring-emerald-500 ring-offset-2 ${active ? "ring-offset-iris-600" : "ring-offset-fog-100 dark:ring-offset-coal-raised"}` : ""}
              />
            </span>
          ) : (
            <span
              className={`grid h-7 w-7 shrink-0 place-items-center rounded-lg ${
                active
                  ? "bg-white/20 text-white"
                  : room.isPrivate
                    ? "bg-ember-500/10 text-ember-500"
                    : "bg-iris-500/10 text-iris-500"
              }`}
            >
              <Icon size={15} />
            </span>
          )}

          <span className="min-w-0 flex-1">
            {/* Avatar and name stay on one line; online state is the avatar ring. */}
            <span className="flex min-w-0 items-center gap-1.5">
              <span className="truncate text-sm font-semibold">
                {room.displayName || room.name}
              </span>

            </span>

            {room.isPrivate && room.inviteId && (
              <span
                className={`mt-0.5 block truncate text-[10px] tracking-wider ${
                  active ? "text-white/70" : "text-ink-600/75 dark:text-neutral-300/80"
                }`}
              >
                ID: {room.inviteId}
              </span>
            )}
          </span>

          {room.unreadCount > 0 && !active && (
            <span className="grid h-5 min-w-5 shrink-0 place-items-center rounded-full bg-ember-500 px-1 text-[10px] font-bold text-white">
              {room.unreadCount > 99 ? "99+" : room.unreadCount}
            </span>
          )}
        </button>

        <button type="button" onClick={() => updatePreferences?.(room, { muted: !room.muted })} aria-label={`${room.muted ? "Unmute" : "Mute"} ${room.displayName || room.name}`} title={room.muted ? "Unmute" : "Mute"} className="rounded-lg p-2 text-ink-600 hover:bg-fog-100 dark:text-neutral-300 dark:hover:bg-white/10">{room.muted ? <FiBellOff size={15} /> : <FiBell size={15} />}</button>
        <button type="button" onClick={() => updatePreferences?.(room, { archived: !room.archived })} aria-label={`${room.archived ? "Unarchive" : "Archive"} ${room.displayName || room.name}`} title={room.archived ? "Unarchive" : "Archive"} className="rounded-lg p-2 text-ink-600 hover:bg-fog-100 dark:text-neutral-300 dark:hover:bg-white/10"><FiArchive size={15} /></button>

        {room.isPrivate && room.isOwner && (
          <button
            type="button"
            onClick={() => deleteRoom(room)}
            aria-label={`Delete ${room.name}`}
            title="Delete room"
            className="rounded-lg p-2 text-red-500 opacity-70 transition hover:bg-red-500/10 hover:opacity-100"
          >
            <FiTrash2 size={15} />
          </button>
        )}
      </li>
    );
  };

  // What to offer when the current tab has nothing in it.
  const emptyActions =
    activeFilter === "public"
      ? [{ label: "Create a public room", onClick: run(createPublicRoom), primary: true }]
      : activeFilter === "private"
        ? [
            { label: "Create a private room", onClick: run(createPrivateRoom), primary: true },
            { label: "Join with an ID", onClick: run(joinPrivateRoom) },
          ]
        : activeFilter === "archived" ? [] : [{ label: "Start a message", onClick: run(startDirectMessage), primary: true }];

  return (
    <aside className="flex h-full w-full flex-col overflow-hidden bg-white safe-t dark:bg-coal">
      <header className="flex min-h-[60px] items-center justify-between border-b border-transparent pl-[18px] pr-3 sm:pl-6">
        <h1 className="font-display text-2xl font-extrabold tracking-tight dark:text-white">Whisper</h1>

        {mobile && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close rooms"
            className="grid h-10 w-10 place-items-center rounded-full transition hover:bg-fog-100 dark:hover:bg-white/10"
          >
            <FiX size={20} />
          </button>
        )}
      </header>

      {/* Search */}
      <div className="mt-2 px-4 pb-1">
        <div className="relative">
          <FiSearch size={17} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-600/75" />

          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search conversations..."
            aria-label="Search conversations"
            className="w-full rounded-xl border border-fog-200 bg-fog-100 py-2.5 pl-10 pr-9 text-sm outline-none transition focus:border-iris-500 focus:ring-2 focus:ring-iris-500/20 dark:border-white/15 dark:bg-coal-raised dark:text-white"
          />

          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="Clear search"
              className="absolute right-2 top-1/2 grid h-6 w-6 -translate-y-1/2 place-items-center rounded-full text-ink-600/75 transition hover:bg-fog-200 dark:hover:bg-white/10"
            >
              <FiX size={14} />
            </button>
          )}
        </div>
      </div>

      {/* Quick actions: create / join are always visible */}
      <section className="px-4 pb-1 pt-2" aria-label="Start something new">
        <div className="grid grid-cols-2 gap-2">
          {quickActions.map(({ label, Icon, tint, onClick }) => (
            <button
              key={label}
              type="button"
              onClick={onClick}
              className="group flex items-center gap-2.5 rounded-xl border border-fog-200 bg-white px-2.5 py-2.5 text-left transition-all duration-200  hover:border-iris-500/40 hover:shadow-md active:scale-95 dark:border-white/15 dark:bg-coal-raised dark:hover:border-iris-400/40"
            >
              <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg transition-transform group-hover:scale-110 ${tint}`}>
                <Icon size={16} />
              </span>
              <span className="min-w-0 truncate text-[13px] font-semibold text-ink-800 dark:text-neutral-100">{label}</span>
            </button>
          ))}
        </div>
      </section>

      {/* Category tabs, with unread badges */}
      <div className="px-4 pt-3">
        <div className="flex gap-1 rounded-xl bg-fog-100 p-1 dark:bg-coal-raised" role="tablist">
          {FILTERS.map(({ id, label, icon: Icon }) => {
            const active = activeFilter === id;
            const { unread } = counts[id];

            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveFilter(id)}
                className={`relative flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-lg px-2 py-2.5 text-xs font-semibold transition-all ${
                  active
                    ? "bg-white text-iris-600  dark:bg-white/10 dark:text-iris-400"
                    : "text-ink-600/75 hover:text-ink-800 dark:text-neutral-300/80"
                }`}
              >
                <Icon size={14} />
                <span>{label}</span>
                {unread > 0 && !active && (
                  <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-ember-500" aria-label={`${unread} unread`} />
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Room list */}
      <nav className="scroll-thin mt-3 flex-1 overflow-y-auto px-4 pb-[calc(var(--safe-bottom)+1rem)]" aria-label="Conversations">
        {hasQuery && people.length > 0 && <div className="mb-4"><p className="mb-2 text-xs font-semibold text-ink-600 dark:text-neutral-300">People</p><ul className="space-y-2">{people.map((person) => <li key={person.id}><button type="button" onClick={() => { searchDirectMessage?.(person.username); onClose?.(); }} className="flex w-full items-center gap-3 rounded-xl bg-fog-100 p-2.5 text-left dark:bg-coal-raised"><Avatar avatar={person.avatar} size={32} /><span className="min-w-0"><span className="block truncate text-sm font-semibold">{person.displayName}</span><span className="block truncate text-xs text-ink-600 dark:text-neutral-300">@{person.username}</span></span></button></li>)}</ul></div>}
        {hasQuery && searchError && <p role="alert" className="mb-3 text-xs text-red-500">Couldn't complete search. Please try again.</p>}
        {hasQuery && messageResults.length > 0 && <div className="mb-4"><p className="mb-2 text-xs font-semibold text-ink-600 dark:text-neutral-300">Messages</p><ul className="space-y-2">{messageResults.map((message) => <li key={message._id}><button type="button" onClick={() => { const room = rooms.find((item) => item.name === message.room); if (room) { joinRoom(room); onClose?.(); } }} className="block w-full rounded-xl bg-fog-100 p-3 text-left dark:bg-coal-raised"><span className="block truncate text-xs font-semibold text-iris-600 dark:text-iris-300">{rooms.find((item) => item.name === message.room)?.displayName || message.room} · {message.user}</span><span className="block truncate text-sm">{message.text}</span></button></li>)}</ul></div>}
        {filteredRooms.length > 0 ? (
          <ul className="space-y-2">{filteredRooms.map(renderRow)}</ul>
        ) : (
          <div className="flex flex-col items-center justify-center px-1 py-3 text-center">
            <div className="mb-3 grid h-14 w-14 place-items-center rounded-2xl bg-fog-100 dark:bg-coal-raised">
              {activeFilter === "public" ? (
                <FiHash size={23} className="text-iris-500" />
              ) : activeFilter === "private" ? (
                <FiLock size={23} className="text-ember-500" />
              ) : (
                <FiMessageCircle size={23} className="text-iris-500" />
              )}
            </div>

            <p className="text-sm font-semibold">{hasQuery ? "No matching conversations" : "Nothing here yet"}</p>

            <p className="mt-1 text-xs text-ink-600/75 dark:text-neutral-300/80">
              {hasQuery ? "Try another search term." : "Get started with one tap:"}
            </p>

            {!hasQuery && (
              <div className="mt-3 flex w-full flex-col gap-2">
                {emptyActions.map(({ label, onClick, primary }) => (
                  <button
                    key={label}
                    type="button"
                    onClick={onClick}
                    className={`rounded-xl px-4 py-2.5 text-sm font-semibold transition active:scale-95 ${
                      primary
                        ? "bg-iris-600 text-white  hover:bg-iris-500"
                        : "border border-fog-200 text-ink-700 hover:bg-fog-100 dark:border-white/10 dark:text-neutral-200 dark:hover:bg-white/10"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </nav>
    </aside>
  );
}

export default Sidebar;
