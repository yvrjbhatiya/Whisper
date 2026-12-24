import {
  FiLock,
  FiX,
  FiSearch,
  FiMessageCircle,
  FiLogIn,
  FiEdit,
  FiMail,
  FiBellOff,
} from "react-icons/fi";
import { useEffect, useMemo, useRef, useState } from "react";
import { LuPin } from "react-icons/lu";
import Avatar from "./Avatar";
import RoomIcon from "./RoomIcon";
import { chatTitle } from "../lib/chatTitle";
import { apiFetch } from "../lib/api";
import ChatSelectionBar from "./ChatSelectionBar";

const FILTERS = [
  { id: "direct", label: "Direct", icon: FiMessageCircle },
  { id: "private", label: "Groups", icon: FiLock },
];

const inFilter = (room, id) =>
  id === "direct" ? room.isDirect : !room.isDirect;

function Sidebar({
  rooms = [],
  token,
  currentRoom,
  joinRoom,
  createPrivateRoom,
  joinPrivateRoom,
  startDirectMessage,
  searchDirectMessage,
  openMessageRequests,
  requestCount = 0,
  openChatActions,
  selectedChat,
  selectionActions,
  onClose,
  mobile,
}) {
  const [query, setQuery] = useState("");
  const [activeFilter, setActiveFilter] = useState("direct");
  const [people, setPeople] = useState([]);
  const [messageResults, setMessageResults] = useState([]);
  const [searchError, setSearchError] = useState(false);
  const longPress = useRef({ timer: null, fired: false });

  const beginLongPress = (room, event) => {
    if (event.button !== 0) return;
    if (room.kicked) {
      longPress.current.fired = false;
      return;
    }
    clearTimeout(longPress.current.timer);
    longPress.current.fired = false;
    longPress.current.x = event.clientX;
    longPress.current.y = event.clientY;
    longPress.current.timer = setTimeout(() => {
      longPress.current.fired = true;
      openChatActions?.(room, mobile ? "drawer" : "sidebar");
    }, 550);
  };
  const endLongPress = () => clearTimeout(longPress.current.timer);
  const moveLongPress = (event) => {
    if (
      Math.hypot(
        event.clientX - longPress.current.x,
        event.clientY - longPress.current.y,
      ) > 10
    )
      endLongPress();
  };
  useEffect(() => () => clearTimeout(longPress.current.timer), []);

  const trimmedQuery = query.trim().toLowerCase().replace(/^@/, "");
  const hasQuery = trimmedQuery.length > 0;

  useEffect(() => {
    if (!hasQuery || !token) {
      setPeople([]);
      setMessageResults([]);
      setSearchError(false);
      return undefined;
    }
    let cancelled = false;
    setPeople([]);
    setMessageResults([]);
    const timer = setTimeout(() => {
      apiFetch(`/api/users/search?q=${encodeURIComponent(trimmedQuery)}`, {
        token,
      })
        .then((data) => {
          if (!cancelled) setPeople(data.users || []);
        })
        .catch(() => {
          if (!cancelled) setSearchError(true);
        });
      apiFetch(`/api/messages/search?q=${encodeURIComponent(query.trim())}`, {
        token,
      })
        .then((data) => {
          if (!cancelled) setMessageResults(data.messages || []);
        })
        .catch(() => {
          if (!cancelled) setSearchError(true);
        });
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [trimmedQuery, query, hasQuery, token]);

  // Every action is one tap away - no menu to open first.
  const run = (action) => () => {
    action?.();
    onClose?.();
  };

  const quickActions = [
    {
      label: "New message",
      Icon: FiEdit,
      tint: "bg-iris-500/10 text-iris-600 dark:text-iris-300",
      onClick: run(startDirectMessage),
    },
    {
      label: "Private group",
      Icon: FiLock,
      tint: "bg-iris-500/10 text-iris-600 dark:text-iris-300",
      onClick: run(createPrivateRoom),
    },
    {
      label: "Join with ID",
      Icon: FiLogIn,
      tint: "bg-iris-500/10 text-iris-600 dark:text-iris-300",
      onClick: run(joinPrivateRoom),
    },
    {
      label: requestCount ? `Requests (${requestCount})` : "Requests",
      Icon: FiMail,
      tint: "bg-iris-500/10 text-iris-600 dark:text-iris-300",
      onClick: run(openMessageRequests),
    },
  ];

  const counts = useMemo(
    () =>
      Object.fromEntries(
        FILTERS.map(({ id }) => {
          const list = rooms.filter((room) => inFilter(room, id));
          return [
            id,
            {
              total: list.length,
              unread: list.reduce(
                (sum, room) => sum + (room.unreadCount || 0),
                0,
              ),
            },
          ];
        }),
      ),
    [rooms],
  );

  const filteredRooms = useMemo(() => {
    return rooms
      .filter((room) => {
        const text =
          `${chatTitle(room)} ${room.peerUsername || ""} ${room.inviteId || ""}`.toLowerCase();
        if (hasQuery) return text.includes(trimmedQuery);
        return inFilter(room, activeFilter);
      })
      .sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)));
  }, [rooms, trimmedQuery, hasQuery, activeFilter]);

  const renderRow = (room) => {
    const active = room.name === currentRoom;

    return (
      <li key={room.name} className="group flex items-center gap-2">
        <button
          type="button"
          data-chat-selection-row={mobile ? "drawer" : "sidebar"}
          onClick={() => {
            if (longPress.current.fired) {
              longPress.current.fired = false;
              return;
            }
            if (selectedChat) {
              openChatActions?.(null, mobile ? "drawer" : "sidebar");
              return;
            }
            joinRoom(room);
          }}
          onPointerDown={(event) => beginLongPress(room, event)}
          onPointerMove={moveLongPress}
          onPointerUp={endLongPress}
          onPointerLeave={endLongPress}
          onPointerCancel={endLongPress}
          onContextMenu={(event) => {
            event.preventDefault();
            endLongPress();
            if (!room.kicked) {
              longPress.current.fired = true;
              openChatActions?.(room, mobile ? "drawer" : "sidebar");
            }
          }}
          aria-current={active ? "page" : undefined}
          className={`flex min-w-0 flex-1 items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition-all duration-200 ${
            active
              ? "bg-iris-600 text-white"
              : "bg-ink-900/[0.025] text-ink-700 hover:bg-ink-900/[0.05] dark:bg-white/[0.06] dark:text-neutral-100 dark:hover:bg-white/[0.1]"
          } ${selectedChat?.name === room.name ? "ring-2 ring-inset ring-iris-500" : ""}`}
        >
          {room.isDirect ? (
            <span className="flex shrink-0 items-center">
              <Avatar
                name={room.peerUsername || room.displayName}
                avatar={room.peerAvatar}
                size={28}
              />
            </span>
          ) : (
            <RoomIcon icon={room.icon} size={28} />
          )}

          <span className="min-w-0 flex-1">
            {/* Avatar and name stay on one line. */}
            <span className="flex min-w-0 items-center gap-1.5">
              <span className="min-w-0 flex-1 truncate text-sm font-semibold">
                {chatTitle(room)}
              </span>
              {(room.pinned || room.muted) && (
                <span
                  className={`inline-flex shrink-0 items-center gap-1 ${active ? "text-white/80" : "text-ink-500 dark:text-neutral-400"}`}
                >
                  {room.pinned && (
                    <LuPin
                      size={13}
                      aria-label="Pinned chat"
                      title="Pinned chat"
                    />
                  )}
                  {room.muted && (
                    <FiBellOff
                      size={13}
                      aria-label="Muted notifications"
                      title="Muted notifications"
                    />
                  )}
                </span>
              )}
            </span>

            {room.kicked && (
              <span className="block text-xs opacity-75">You were removed</span>
            )}
          </span>

          {room.unreadCount > 0 && !active && (
            <span className="grid h-5 min-w-5 shrink-0 place-items-center rounded-full bg-iris-600 px-1 text-[10px] font-bold text-white">
              {room.unreadCount > 99 ? "99+" : room.unreadCount}
            </span>
          )}
        </button>
      </li>
    );
  };

  return (
    <aside className="flex h-full w-full flex-col overflow-hidden bg-white safe-t dark:bg-coal">
      <header className="flex min-h-[60px] items-center justify-between border-b border-transparent sidebar-gutter">
        {selectedChat ? (
          <ChatSelectionBar room={selectedChat} {...selectionActions} />
        ) : (
          <>
            <h1 className="font-display text-2xl font-extrabold tracking-tight dark:text-white">
              Whisper
            </h1>

            {mobile && (
              <button
                type="button"
                onClick={onClose}
                aria-label="Close groups"
                className="grid h-10 w-10 place-items-center rounded-full transition hover:bg-fog-100 dark:hover:bg-white/10"
              >
                <FiX size={20} />
              </button>
            )}
          </>
        )}
      </header>

      {/* Search */}
      <div className="mt-3 sidebar-gutter">
        <div className="relative">
          <FiSearch
            size={17}
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-600/75"
          />

          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search conversations..."
            aria-label="Search conversations"
            className="w-full rounded-xl border border-fog-200 bg-fog-100 py-2.5 pl-10 pr-9 text-sm outline-none transition focus:border-iris-500 focus:ring-2 focus:ring-iris-500/20 dark:border-white/15 dark:bg-coal-input dark:text-white"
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
      <section className="sidebar-gutter pt-3" aria-label="Start something new">
        <div className="grid grid-cols-2 gap-2">
          {quickActions.map(({ label, Icon, tint, onClick }) => (
            <button
              key={label}
              type="button"
              onClick={onClick}
              className="group flex min-h-14 min-w-0 items-center gap-2 rounded-xl border border-fog-200 bg-white p-2 text-left transition-all duration-200  hover:border-iris-500/40 hover:shadow-md active:scale-95 dark:border-white/15 dark:bg-coal-raised dark:hover:border-iris-400/40"
            >
              <span
                className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg transition-transform group-hover:scale-110 ${tint}`}
              >
                <Icon size={16} />
              </span>
              <span className="min-w-0 break-words text-[13px] font-semibold leading-tight text-ink-800 dark:text-neutral-100">
                {label}
              </span>
            </button>
          ))}
        </div>
      </section>

      {/* Category tabs, with unread badges */}
      <div className="sidebar-gutter pt-3">
        <div
          className="flex gap-1 rounded-xl bg-fog-100 p-1 dark:bg-coal-raised"
          role="tablist"
        >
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
                  <span
                    className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-iris-600"
                    aria-label={`${unread} unread`}
                  />
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Room list */}
      <nav
        className="scroll-thin mt-2 min-h-0 flex-1 overflow-y-auto sidebar-gutter pb-[calc(var(--safe-bottom)+1rem)]"
        aria-label="Conversations"
      >
        {hasQuery && people.length > 0 && (
          <div className="mb-4">
            <p className="mb-2 text-xs font-semibold text-ink-600 dark:text-neutral-300">
              People
            </p>
            <ul className="space-y-2">
              {people.map((person) => (
                <li key={person.id}>
                  <button
                    type="button"
                    onClick={() => {
                      searchDirectMessage?.(person.username);
                      onClose?.();
                    }}
                    className="flex w-full items-center gap-3 rounded-xl bg-fog-100 p-2.5 text-left dark:bg-coal-raised"
                  >
                    <Avatar avatar={person.avatar} size={32} />
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-semibold">
                        {person.displayName}
                      </span>
                      <span className="block truncate text-xs text-ink-600 dark:text-neutral-300">
                        @{person.username}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        {hasQuery && searchError && (
          <p role="alert" className="mb-3 text-xs text-red-500">
            Couldn't complete search. Please try again.
          </p>
        )}
        {hasQuery && messageResults.length > 0 && (
          <div className="mb-4">
            <p className="mb-2 text-xs font-semibold text-ink-600 dark:text-neutral-300">
              Messages
            </p>
            <ul className="space-y-2 ">
              {messageResults.map((message) => (
                <li key={message._id}>
                  <button
                    type="button"
                    onClick={() => {
                      const room = rooms.find(
                        (item) => item.name === message.room,
                      );
                      if (room) {
                        joinRoom(room);
                        onClose?.();
                      }
                    }}
                    className="block w-full rounded-xl bg-fog-100 p-3 text-left dark:bg-coal-raised"
                  >
                    <span className="block truncate text-xs font-semibold text-iris-600 dark:text-iris-300">
                      {chatTitle(
                        rooms.find((item) => item.name === message.room),
                      )}{" "}
                      · {message.user}
                    </span>
                    <span className="block truncate text-sm">
                      {message.text}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        {filteredRooms.length > 0 ? (
          <ul className="space-y-2">{filteredRooms.map(renderRow)}</ul>
        ) : (
          <div className="flex flex-col items-center justify-center px-1 py-3 text-center">
            <p className="text-sm font-semibold">
              {hasQuery
                ? "No matching conversations"
                : activeFilter === "private"
                  ? "No private groups yet"
                  : "No direct chats yet"}
            </p>

            {hasQuery && (
              <p className="mt-1 text-xs text-ink-600/75 dark:text-neutral-300/80">
                Try another search term.
              </p>
            )}
          </div>
        )}
      </nav>
    </aside>
  );
}

export default Sidebar;
