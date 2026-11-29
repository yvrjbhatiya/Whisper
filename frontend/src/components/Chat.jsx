import { useState, useEffect, useRef, useCallback } from "react";
import PropTypes from "prop-types";
import logo from "../images/logo.png";
import {
  FiSun,
  FiMoon,
  FiLock,
  FiHash,
  FiMessageCircle,
  FiLogOut,
  FiUser,
  FiChevronDown,
  FiBell,
  FiX,
} from "react-icons/fi";
import { notify, isRetryable } from "../lib/notify";
import { apiFetch } from "../lib/api";
import { formatLastSeen } from "../lib/config";
import socket from "../socket";
import Sidebar from "../utility/Sidebar";
import Messages from "../utility/Messages";
import InputBox from "../utility/InputBox";
import CreatePrivateRoomModal from "../utility/CreatePrivateRoomModal";
import JoinPrivateRoomModal from "../utility/JoinPrivateRoomModal";
import ProfilePage from "../utility/ProfilePage";
import ProfileModal from "../utility/ProfileModal";
import Avatar from "../utility/Avatar";
import DirectMessageModal from "../utility/DirectMessageModal";
import PrivateRoomPage from "../utility/PrivateRoomPage";

const isDirectRoom = (room) =>
  Boolean(
    room?.isDirect ||
    room?.isDM ||
    room?.type === "direct" ||
    room?.type === "dm" ||
    room?.roomType === "direct",
  );

const readCache = (key, fallback) => {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
};

const writeCache = (key, value) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* caching is optional */
  }
};

function Chat({
  user,
  token,
  onProfileChange,
  isDarkTheme,
  toggleTheme,
  onLogout,
}) {
  const username = user?.username || "";
  const displayName = user?.displayName || username || "there";

  const [messages, setMessages] = useState([]);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [rooms, setRooms] = useState(() => readCache("whisperRooms", []));
  const [currentRoom, setCurrentRoom] = useState("");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [createPrivate, setCreatePrivate] = useState(false);
  const [showJoinPrivate, setShowJoinPrivate] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [showProfile, setShowProfile] = useState(false);
  const [showDirectMessage, setShowDirectMessage] = useState(false);
  const [privateRoomPage, setPrivateRoomPage] = useState("");
  const [presence, setPresence] = useState({});
  const [lastSeen, setLastSeen] = useState({});
  const [notifications, setNotifications] = useState([]);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [profiles, setProfiles] = useState(() =>
    readCache("whisperProfiles", {}),
  );
  const [viewProfileId, setViewProfileId] = useState(null);
  const [editingMessage, setEditingMessage] = useState(null);

  const roomRef = useRef("");
  const requestedProfiles = useRef(new Set());
  const accountRef = useRef(null);
  const notificationsRef = useRef(null);

  roomRef.current = currentRoom;

  useEffect(() => {
    setEditingMessage(null);
  }, [currentRoom]);

  useEffect(() => {
    const handlePointerDown = (event) => {
      if (accountRef.current && !accountRef.current.contains(event.target)) {
        setAccountOpen(false);
      }

      if (
        notificationsRef.current &&
        !notificationsRef.current.contains(event.target)
      ) {
        setNotificationsOpen(false);
      }
    };

    const handleKeyDown = (event) => {
      if (event.key === "Escape") {
        setNotificationsOpen(false);
        setAccountOpen(false);
        setDrawerOpen(false);
      }
    };

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  useEffect(() => {
    const onMessage = (message) => {
      if (!message?._id) return;

      if (message.room === roomRef.current) {
        setMessages((previous) =>
          previous.some((item) => item._id === message._id)
            ? previous
            : [...previous, message],
        );

        if (String(message.userId) !== String(user?.id)) {
          socket.emit("messageReceived", { messageId: message._id });
          socket.emit("markRead", { room: message.room });
        }
      }
    };

    const onMessageUpdated = (message) => {
      setMessages((previous) =>
        previous.map((item) => (item._id === message._id ? message : item)),
      );
    };

    const onMessageDeleted = (message) => {
      setMessages((previous) =>
        previous.map((item) => (item._id === message._id ? message : item)),
      );
    };

    const onMessageRead = ({ messageId, readerId }) => {
      setMessages((previous) =>
        previous.map((item) =>
          item._id === messageId
            ? {
                ...item,
                readBy: [...new Set([...(item.readBy || []), readerId])],
              }
            : item,
        ),
      );
    };

    const onMessageDelivered = ({ messageId, recipientId }) => {
      setMessages((previous) =>
        previous.map((item) =>
          item._id === messageId
            ? {
                ...item,
                deliveredTo: [
                  ...new Set([...(item.deliveredTo || []), recipientId]),
                ],
              }
            : item,
        ),
      );
    };

    const onDirectNotification = (notice) => {
      if (notice.room === roomRef.current) return;

      setNotifications((previous) =>
        [
          { ...notice, id: notice.id },
          ...previous.filter((item) => item.id !== notice.id),
        ].slice(0, 20),
      );

      notify.message(notice.title, { toastId: `dm-${notice.id}` });
      loadRooms();
    };

    const onRoomRead = ({ room }) => {
      setRooms((previous) =>
        previous.map((item) =>
          item.name === room ? { ...item, unreadCount: 0 } : item,
        ),
      );
    };

    const onProfileUpdated = (profile) => {
      setProfiles((previous) => ({
        ...previous,
        [String(profile.id)]: profile,
      }));
      loadRooms();
    };

    const onPresence = ({ userId, online, lastSeen: seenAt }) => {
      setPresence((previous) => ({ ...previous, [userId]: online }));
      if (!online && seenAt) {
        setLastSeen((previous) => ({ ...previous, [userId]: seenAt }));
      }
    };

    const onPresenceSnapshot = (ids) =>
      setPresence(Object.fromEntries((ids || []).map((id) => [id, true])));

    socket.on("message", onMessage);
    socket.on("messageUpdated", onMessageUpdated);
    socket.on("messageDeleted", onMessageDeleted);
    socket.on("messageRead", onMessageRead);
    socket.on("messageDelivered", onMessageDelivered);
    socket.on("directNotification", onDirectNotification);
    socket.on("roomRead", onRoomRead);
    socket.on("userPresence", onPresence);
    socket.on("presenceSnapshot", onPresenceSnapshot);
    socket.on("profileUpdated", onProfileUpdated);

    return () => {
      socket.off("message", onMessage);
      socket.off("messageUpdated", onMessageUpdated);
      socket.off("messageDeleted", onMessageDeleted);
      socket.off("messageRead", onMessageRead);
      socket.off("messageDelivered", onMessageDelivered);
      socket.off("directNotification", onDirectNotification);
      socket.off("roomRead", onRoomRead);
      socket.off("userPresence", onPresence);
      socket.off("presenceSnapshot", onPresenceSnapshot);
      socket.off("profileUpdated", onProfileUpdated);
    };
  }, [user?.id]);

  useEffect(() => {
    let wasDown = false;

    const markDown = (message) => {
      wasDown = true;
      notify.warning(message, {
        title: "Connection lost",
        icon: "offline",
        toastId: "socket-down",
        autoClose: false,
      });
    };

    const onConnect = () => {
      if (!wasDown) return;
      wasDown = false;
      notify.dismiss("socket-down");
      notify.success("Messages will send again.", {
        title: "Back online",
        toastId: "socket-up",
      });
      loadRooms();
    };

    const onDisconnect = (reason) => {
      if (reason === "io client disconnect") return;
      markDown("Trying to reconnect…");
    };

    const onConnectError = (error) => {
      if (/authentication/i.test(error?.message || "")) {
        window.dispatchEvent(new Event("whisper:unauthorized"));
        return;
      }

      if (!wasDown) markDown("Can't reach the chat server. Retrying…");
    };

    const onAppError = ({ message } = {}) =>
      notify.error(message || "Something went wrong. Please try again.", {
        title: "Action failed",
      });

    const onOffline = () =>
      notify.warning("Messages can't be sent until you're back online.", {
        title: "You're offline",
        icon: "offline",
        toastId: "browser-offline",
        autoClose: false,
      });

    const onOnline = () => notify.dismiss("browser-offline");

    socket.on("connect", onConnect);
    socket.on("disconnect", onDisconnect);
    socket.on("connect_error", onConnectError);
    socket.on("appError", onAppError);

    window.addEventListener("offline", onOffline);
    window.addEventListener("online", onOnline);

    if (navigator.onLine === false) onOffline();

    return () => {
      socket.off("connect", onConnect);
      socket.off("disconnect", onDisconnect);
      socket.off("connect_error", onConnectError);
      socket.off("appError", onAppError);
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("online", onOnline);
      notify.dismiss("socket-down");
      notify.dismiss("browser-offline");
    };
  }, []);

  useEffect(() => {
    if (!token) return;

    socket.auth = { token };
    socket.connect();

    return () => socket.disconnect();
  }, [token]);

  const loadRooms = useCallback(
    function load() {
      apiFetch("/api/rooms", { token })
        .then(setRooms)
        .catch((error) =>
          notify.fail(error, "Couldn't load your rooms.", {
            toastId: "rooms-load",
            action: isRetryable(error)
              ? { label: "Try again", onClick: load }
              : undefined,
          }),
        );
    },
    [token],
  );

  useEffect(() => {
    loadRooms();
  }, [loadRooms]);

  useEffect(() => {
    if (!token) return;

    apiFetch("/api/users/me", { token })
      .then((data) => data?.user && onProfileChange?.(data.user))
      .catch(() => {});
  }, [token]);

  useEffect(() => {
    writeCache("whisperProfiles", profiles);
  }, [profiles]);

  useEffect(() => {
    if (rooms.length) writeCache("whisperRooms", rooms);
  }, [rooms]);

  const ensureProfiles = useCallback(
    (ids) => {
      const missing = [...new Set(ids.filter(Boolean).map(String))].filter(
        (id) => !requestedProfiles.current.has(id),
      );

      if (!missing.length || !token) return;

      missing.forEach((id) => requestedProfiles.current.add(id));

      apiFetch(`/api/users/profiles?ids=${missing.join(",")}`, { token })
        .then(({ profiles: list }) =>
          setProfiles((previous) => ({
            ...previous,
            ...Object.fromEntries(list.map((item) => [String(item.id), item])),
          })),
        )
        .catch(() =>
          missing.forEach((id) => requestedProfiles.current.delete(id)),
        );
    },
    [token],
  );

  useEffect(() => {
    ensureProfiles(messages.map((message) => message.userId));
  }, [messages, ensureProfiles]);

  useEffect(() => {
    if (!currentRoom) {
      setMessages([]);
      setLoadingMessages(false);
      return;
    }

    let cancelled = false;

    setLoadingMessages(true);
    setMessages([]);

    apiFetch(`/api/messages/getMessages/${encodeURIComponent(currentRoom)}`, {
      token,
    })
      .then((data) => {
        if (!cancelled) {
          setMessages(data);

          data
            .filter((message) => String(message.userId) !== String(user?.id))
            .forEach((message) =>
              socket.emit("messageReceived", {
                messageId: message._id,
              }),
            );
        }
      })
      .catch((error) => {
        if (!cancelled) {
          notify.fail(error, "Couldn't load earlier messages.", {
            toastId: "messages-load",
          });
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingMessages(false);
      });

    return () => {
      cancelled = true;
    };
  }, [currentRoom, token]);

  useEffect(() => {
    const active = rooms.find((room) => room.name === currentRoom);

    if (active?.isDirect && currentRoom) {
      socket.emit("markRead", { room: currentRoom });
    }

    if (socket.connected) {
      const peerIds = rooms
        .filter((room) => room.isDirect && room.peerId)
        .map((room) => room.peerId);

      socket.emit("getPresence", peerIds, (status) =>
        setPresence((previous) => ({ ...previous, ...status })),
      );
    }
  }, [currentRoom, rooms]);

  const enterRoom = useCallback((roomName) => {
    if (!roomName) return;

    if (roomRef.current && roomRef.current !== roomName) {
      socket.emit("leaveRoom", roomRef.current);
    }

    socket.emit("joinRoom", roomName);
    setCurrentRoom(roomName);
    setDrawerOpen(false);
    setShowProfile(false);
    setPrivateRoomPage("");
  }, []);

  const joinRoom = (room) => {
    if (!room?.name) return;

    if (room.name === currentRoom) {
      setDrawerOpen(false);
      return;
    }

    enterRoom(room.name);
  };

  const openPrivateRoom = (room) => {
    if (!room?.name) return;
    enterRoom(room.name);
    setPrivateRoomPage(room.name);
  };

  const leaveRoom = () => {
    if (currentRoom) socket.emit("leaveRoom", currentRoom);
    setCurrentRoom("");
    setMessages([]);
  };

  const createPrivateRoom = (roomName, isPrivate, password, description) => {
    apiFetch("/api/rooms/createRoom", {
      method: "POST",
      token,
      body: { roomName, isPrivate, password, description },
    })
      .then((data) => {
        if (data?.inviteId) {
          notify.info(
            `Room ID: ${data.inviteId}. Share it with the password so guests can join.`,
            { title: "Private room ready", icon: "lock", autoClose: 12000 },
          );
        }

        notify.success(`“${roomName}” is ready to use.`, {
          title: "Room created",
        });
        setShowCreate(false);
        loadRooms();
      })
      .catch((error) =>
        notify.fail(error, "Couldn't create the room. Try again.", {
          title: error.status === 409 ? "Name already in use" : undefined,
        }),
      );
  };

  const joinPrivateRoomRequest = (inviteId, password) => {
    apiFetch("/api/rooms/join-private", {
      method: "POST",
      token,
      body: { inviteId, password },
    })
      .then((data) => {
        setShowJoinPrivate(false);
        loadRooms();
        enterRoom(data.room.name);
        notify.success(data.room.name, { title: "Joined room" });
      })
      .catch((error) =>
        notify.fail(error, "Couldn't join that room.", {
          title:
            error.status === 401 || error.status === 403
              ? "Can't join room"
              : undefined,
        }),
      );
  };

  const startDirectMessage = (targetUsername) => {
    apiFetch("/api/rooms/direct", {
      method: "POST",
      token,
      body: { username: targetUsername },
    })
      .then((data) => {
        setShowDirectMessage(false);
        loadRooms();
        enterRoom(data.room.name);
      })
      .catch((error) =>
        notify.fail(error, "Couldn't start a direct message.", {
          title: error.status === 404 ? "User not found" : undefined,
        }),
      );
  };

  const deleteRoom = (room) => {
    if (
      !window.confirm(
        `Delete “${room.name}”? This permanently removes every message in it.`,
      )
    ) {
      return;
    }

    apiFetch(`/api/rooms/${encodeURIComponent(room.name)}`, {
      method: "DELETE",
      token,
    })
      .then(() => {
        if (currentRoom === room.name) leaveRoom();
        loadRooms();
        notify.success(room.name, { title: "Room deleted" });
      })
      .catch((error) => notify.fail(error, "Couldn't delete that room."));
  };

  const requireConnection = () => {
    if (socket.connected) return true;

    notify.error("Please wait a moment and try again.", {
      title: "Not connected yet",
      icon: "offline",
      toastId: "not-connected",
    });

    return false;
  };

  const editMessage = (messageId, text) =>
    requireConnection() && socket.emit("editMessage", { messageId, text });

  const deleteMessage = (messageId) =>
    requireConnection() && socket.emit("deleteMessage", { messageId });

  const sidebarOpen = drawerOpen && !currentRoom;

  const activeRoom = rooms.find((room) => room.name === currentRoom);
  const activeRoomIsDirect = isDirectRoom(activeRoom);
  const activeRoomIsPrivate = Boolean(activeRoom?.isPrivate);

  const activePeerOnline = activeRoom?.peerId
    ? presence[String(activeRoom.peerId)]
    : false;

  // "online", or "last seen …" when offline (nothing if we have never seen them leave)
  const peerLastSeen = activeRoom?.peerId
    ? lastSeen[String(activeRoom.peerId)] || activeRoom.peerLastSeen
    : null;
  const peerStatus = activePeerOnline ? "online" : formatLastSeen(peerLastSeen);

  const unreadNotifications = notifications.length;

  const clearNotifications = () => {
    setNotifications([]);
    setNotificationsOpen(false);
  };

  const allProfiles = {
    ...profiles,
    [String(user?.id)]: user,
  };

  const sidebarProps = {
    rooms,
    currentRoom,
    joinRoom,
    openPrivateRoom,
    createPublicRoom: () => {
      setCreatePrivate(false);
      setShowCreate(true);
      setDrawerOpen(false);
    },
    createPrivateRoom: () => {
      setCreatePrivate(true);
      setShowCreate(true);
      setDrawerOpen(false);
    },
    joinPrivateRoom: () => {
      setShowJoinPrivate(true);
      setDrawerOpen(false);
    },
    startDirectMessage: () => {
      setShowDirectMessage(true);
      setDrawerOpen(false);
    },
    deleteRoom,
    presence,
  };

  return (
    <div className="h-app flex min-h-0 overflow-hidden bg-fog-50 text-ink-900 dark:bg-coal dark:text-neutral-100">
      {/* Desktop sidebar */}
      <div className="hidden min-h-0 w-72 shrink-0 border-r border-fog-200 dark:border-white/10 md:block lg:w-80">
        <Sidebar {...sidebarProps} />
      </div>

      {/* Mobile sidebar drawer */}
      <div
        className={`fixed inset-0 z-40 transition-[visibility] duration-300 md:hidden ${
          sidebarOpen ? "visible" : "invisible"
        }`}
        role="dialog"
        aria-modal="true"
        aria-label="Rooms"
        aria-hidden={!sidebarOpen}
      >
        <button
          type="button"
          tabIndex={sidebarOpen ? 0 : -1}
          aria-label="Close rooms menu"
          className={`absolute inset-0 h-full w-full cursor-default bg-black/60 transition-opacity duration-300  ${
            sidebarOpen ? "opacity-100" : "opacity-0"
          }`}
          onClick={() => setDrawerOpen(false)}
        />

        <div
          className={`absolute inset-y-0 left-0 w-[88%] max-w-[360px] shadow-2xl transition-transform duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] ${
            sidebarOpen ? "translate-x-0" : "-translate-x-full"
          }`}
        >
          <Sidebar
            {...sidebarProps}
            mobile
            onClose={() => setDrawerOpen(false)}
          />
        </div>
      </div>

      <section className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {/* STICKY NAVIGATION HEADER */}
        <header className="sticky top-0 z-30 flex min-h-[60px] shrink-0 items-center justify-between gap-2 border-b border-fog-200 bg-white/95 px-4 backdrop-blur-xl dark:border-white/15 dark:bg-coal-raised/95 sm:gap-3 sm:px-4 sm:py-2">
          {!currentRoom && (
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="Open rooms"
              className="shrink-0 rounded-xl px-2 py-2 font-display text-2xl font-extrabold tracking-tight transition active:scale-95 hover:bg-fog-100 dark:text-white dark:hover:bg-white/10 md:hidden"
            >
              Whisper
            </button>
          )}

          {/* Room information */}
          <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-2.5">
            {currentRoom ? (
              activeRoomIsDirect && activeRoom?.peerId ? (
                <button
                  type="button"
                  onClick={() => setViewProfileId(activeRoom.peerId)}
                  title="View profile"
                  className="flex min-w-0 items-center gap-2.5 rounded-xl text-left transition"
                >
                  {/* Avatar */}
                  <span className="relative flex shrink-0 items-center justify-center">
                    <Avatar
                      name={activeRoom.peerUsername || activeRoom.displayName}
                      avatar={
                        allProfiles[String(activeRoom.peerId)]?.avatar ??
                        activeRoom.peerAvatar
                      }
                      size={36}
                    />
                  </span>

                  {/* Name + Status */}
                  <span className="flex min-w-0 flex-col justify-center gap-0.5">
                    <span className="block truncate text-base font-bold capitalize leading-tight tracking-tight text-ink-900 dark:text-white">
                      {allProfiles[String(activeRoom.peerId)]?.displayName ||
                        activeRoom.displayName}
                    </span>

                    {peerStatus && (
                      <span
                        className={`block truncate text-xs leading-none ${
                          activePeerOnline
                            ? "text-ink-800 dark:text-neutral-400 ml-0.5"
                            : "text-ink-800 dark:text-neutral-400 ml-0.5"
                        }`}
                      >
                        {peerStatus}
                      </span>
                    )}
                  </span>
                </button>
              ) : (
                <>
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-iris-500/10 text-iris-600 dark:bg-iris-500/15 dark:text-iris-300">
                    {activeRoomIsDirect ? (
                      <FiMessageCircle size={18} />
                    ) : activeRoomIsPrivate ? (
                      <FiLock size={18} />
                    ) : (
                      <FiHash size={18} />
                    )}
                  </span>

                  <div className="min-w-0">
                    <h1 className="truncate text-sm font-bold tracking-tight text-ink-900 dark:text-white sm:text-base">
                      {activeRoom?.displayName || currentRoom}
                    </h1>
                  </div>
                </>
              )
            ) : null}
          </div>

          {/* Exit chat */}
          {currentRoom && (
            <button
              type="button"
              onClick={leaveRoom}
              aria-label="Exit chat"
              title="Exit chat"
              className="flex h-10  shrink-0 items-center gap-1.5 rounded-xl bg-red-500/10 px-3.5 text-sm font-semibold text-red-500 transition hover:bg-red-500/15 active:scale-95"
            >
              <FiLogOut size={16} />
            </button>
          )}

          {/* Header actions */}
          <div
            className={`shrink-0 items-center gap-1 sm:gap-2 ${
              currentRoom ? "hidden md:flex" : "flex"
            }`}
          >
            {/* Notifications */}
            <div ref={notificationsRef} className="sm:relative">
              <button
                type="button"
                onClick={() => setNotificationsOpen((open) => !open)}
                aria-label="Notifications"
                aria-expanded={notificationsOpen}
                className="relative grid h-10 w-10 place-items-center rounded-xl text-ink-600 transition hover:bg-fog-100 dark:text-neutral-200 dark:hover:bg-white/10"
              >
                <FiBell size={19} />

                {unreadNotifications > 0 && (
                  <span className="absolute right-1 top-1 grid h-4 min-w-4 place-items-center rounded-full bg-ember-500 px-1 text-[9px] font-bold text-white">
                    {Math.min(unreadNotifications, 99)}
                  </span>
                )}
              </button>

              {notificationsOpen && (
                <div
                  role="dialog"
                  aria-label="Notifications"
                  className="absolute inset-x-3 top-full z-50 mt-2 max-h-[min(70vh,420px)] overflow-y-auto rounded-2xl border border-fog-200 bg-white p-2 shadow-xl animate-pop dark:border-white/10 dark:bg-coal-raised sm:inset-x-auto sm:right-0 sm:top-12 sm:mt-0 sm:w-80"
                >
                  <div className="flex items-center justify-between px-2 py-1.5">
                    <span className="text-sm font-bold">Notifications</span>

                    {notifications.length > 0 ? (
                      <button
                        type="button"
                        onClick={clearNotifications}
                        className="rounded-lg px-2.5 py-1.5 text-xs font-semibold text-iris-600 transition hover:bg-iris-600/10 dark:text-iris-300"
                      >
                        Clear
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setNotificationsOpen(false)}
                        aria-label="Close notifications"
                        title="Close"
                        className="grid h-8 w-8 place-items-center rounded-lg text-ink-600/80 transition hover:bg-fog-100 dark:text-neutral-300 dark:hover:bg-white/10"
                      >
                        <FiX size={16} />
                      </button>
                    )}
                  </div>

                  {notifications.length ? (
                    notifications.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          enterRoom(item.room);
                          setNotifications((items) =>
                            items.filter((notice) => notice.id !== item.id),
                          );
                          setNotificationsOpen(false);
                        }}
                        className="block w-full rounded-xl px-3 py-2.5 text-left transition hover:bg-fog-100 dark:hover:bg-white/10"
                      >
                        <span className="block truncate text-sm font-bold">
                          {item.title}
                        </span>

                        <span className="block truncate text-xs text-ink-500 dark:text-neutral-400">
                          {item.text}
                        </span>
                      </button>
                    ))
                  ) : (
                    <p className="px-3 py-6 text-center text-xs text-ink-400">
                      You're all caught up.
                    </p>
                  )}
                </div>
              )}
            </div>

            {/* Desktop theme toggle */}
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={
                isDarkTheme ? "Switch to light theme" : "Switch to dark theme"
              }
              title={isDarkTheme ? "Light theme" : "Dark theme"}
              className="hidden h-10 w-10 shrink-0 place-items-center rounded-xl bg-fog-100 text-ink-700 transition hover:bg-fog-200 dark:bg-white/10 dark:text-neutral-200 dark:hover:bg-white/15 sm:grid"
            >
              {isDarkTheme ? <FiSun size={18} /> : <FiMoon size={18} />}
            </button>

            {/* Account menu */}
            <div className="relative shrink-0" ref={accountRef}>
              <button
                type="button"
                onClick={() => setAccountOpen((open) => !open)}
                aria-expanded={accountOpen}
                aria-label="Account menu"
                className="flex h-10 items-center gap-1.5 rounded-xl px-1.5 transition hover:bg-fog-100 dark:hover:bg-white/10 sm:px-2"
              >
                <Avatar name={username} avatar={user?.avatar} size={32} />

                <span className="hidden max-w-28 truncate text-sm font-semibold sm:block">
                  {displayName}
                </span>

                <FiChevronDown
                  size={14}
                  className={`hidden shrink-0 text-ink-400 transition-transform sm:block ${
                    accountOpen ? "rotate-180" : ""
                  }`}
                />
              </button>

              {accountOpen && (
                <div className="absolute right-0 top-12 z-50 w-56 overflow-hidden rounded-2xl border border-fog-200 bg-white p-1.5 shadow-xl animate-pop dark:border-white/10 dark:bg-coal-raised">
                  <div className="flex items-center gap-3 border-b border-fog-200 px-3 py-3 dark:border-white/15">
                    <Avatar name={username} avatar={user?.avatar} size={40} />

                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold">
                        {displayName}
                      </p>

                      {username && (
                        <p className="truncate text-xs font-medium text-iris-600 dark:text-iris-300">
                          @{username}
                        </p>
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setShowProfile(true);
                      setAccountOpen(false);
                      setDrawerOpen(false);
                    }}
                    className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-sm font-medium transition hover:bg-fog-100 dark:hover:bg-white/10"
                  >
                    <FiUser size={16} />
                    My profile
                  </button>

                  {/* Mobile theme toggle */}
                  <button
                    type="button"
                    onClick={() => {
                      toggleTheme();
                      setAccountOpen(false);
                    }}
                    className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-sm font-medium transition hover:bg-fog-100 dark:hover:bg-white/10 sm:hidden"
                  >
                    {isDarkTheme ? <FiSun size={16} /> : <FiMoon size={16} />}
                    {isDarkTheme ? "Light theme" : "Dark theme"}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setAccountOpen(false);
                      onLogout?.();
                    }}
                    className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-sm font-medium text-red-500 transition hover:bg-red-500/10"
                  >
                    <FiLogOut size={16} />
                    Log out
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Main content: only this area changes/scrolls */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          {showProfile ? (
            <ProfilePage
              user={user}
              token={token}
              onSave={onProfileChange}
              onBack={() => setShowProfile(false)}
            />
          ) : privateRoomPage ? (
            <PrivateRoomPage
              roomName={privateRoomPage}
              token={token}
              onOpenChat={() => setPrivateRoomPage("")}
              onBack={() => setPrivateRoomPage("")}
              onChanged={loadRooms}
            />
          ) : currentRoom ? (
            <>
              <Messages
                messages={messages}
                user={username}
                userId={user?.id}
                currentRoom={currentRoom}
                loading={loadingMessages}
                onStartEdit={setEditingMessage}
                onDeleteMessage={deleteMessage}
                peerId={activeRoom?.peerId}
                isDirect={activeRoomIsDirect}
                profiles={allProfiles}
                onOpenProfile={setViewProfileId}
                token={token}
              />

              <InputBox
                currentRoom={currentRoom}
                onLeave={leaveRoom}
                editing={editingMessage}
                onCancelEdit={() => setEditingMessage(null)}
                onSubmitEdit={editMessage}
              />
            </>
          ) : (
            <div className="aurora grid min-h-0 flex-1 place-items-center overflow-y-auto px-6 text-center">
              <div className="max-w-md animate-pop py-10">
                <img
                  src={logo}
                  alt=""
                  width={72}
                  height={72}
                  className="mx-auto mb-6 rounded-3xl"
                />

                <h2 className="font-display text-4xl font-extrabold leading-tight tracking-tight sm:text-5xl">
                  Hey {displayName}, let's whisper!
                </h2>

                <p className="mt-3 text-ink-600/80 italic dark:text-neutral-300/80">
                  Join a room or create your own to start chatting.
                </p>

                <button
                  type="button"
                  onClick={() => setDrawerOpen(true)}
                  className="mt-6 rounded-xl bg-iris-600 px-6 py-3 text-sm font-semibold text-white shadow-lg shadow-iris-600/25 transition hover:bg-iris-500 active:scale-95 md:hidden"
                >
                  Open chats
                </button>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Modals */}
      {showCreate && (
        <CreatePrivateRoomModal
          createPrivateRoom={createPrivateRoom}
          defaultPrivate={createPrivate}
          onClose={() => setShowCreate(false)}
        />
      )}

      {showJoinPrivate && (
        <JoinPrivateRoomModal
          onJoin={joinPrivateRoomRequest}
          onClose={() => setShowJoinPrivate(false)}
        />
      )}

      {viewProfileId && (
        <ProfileModal
          userId={viewProfileId}
          token={token}
          cached={allProfiles[String(viewProfileId)]}
          onClose={() => setViewProfileId(null)}
        />
      )}

      {showDirectMessage && (
        <DirectMessageModal
          onStart={startDirectMessage}
          onClose={() => setShowDirectMessage(false)}
        />
      )}
    </div>
  );
}

Chat.propTypes = {
  user: PropTypes.object,
  token: PropTypes.string,
  onProfileChange: PropTypes.func,
  isDarkTheme: PropTypes.bool,
  toggleTheme: PropTypes.func,
  onLogout: PropTypes.func,
};

export default Chat;
