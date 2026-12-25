import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import PropTypes from "prop-types";
import { Capacitor } from "@capacitor/core";
import { Haptics, ImpactStyle } from "@capacitor/haptics";
import { Keyboard } from "@capacitor/keyboard";
import logo from "../images/logo.svg";
import {
  FiMessageCircle,
  FiBell,
  FiX,
  FiUsers,
  FiLogIn,
  FiArrowLeft,
  FiSearch,
  FiBellOff,
  FiTrash2,
  FiCornerUpLeft,
  FiCopy,
  FiEdit2,
  FiType,
  FiPlus,
} from "react-icons/fi";
import { BsFillChatLeftDotsFill } from "react-icons/bs";
import { GoShareAndroid } from "react-icons/go";
import { LuPin } from "react-icons/lu";
import { notify, isRetryable } from "../lib/notify";
import { apiFetch } from "../lib/api";
import { useConfirm } from "../lib/confirmation";
import { formatLastSeen, formatTime } from "../lib/config";
import socket from "../socket";
import ChatSelectionBar from "../utility/ChatSelectionBar";
import NotificationsPopover from "../utility/NotificationsPopover";
import HomeSearchPage from "../utility/HomeSearchPage";
import HomeFilterModal from "../utility/HomeFilterModal";
import Messages from "../utility/Messages";
import InputBox from "../utility/InputBox";
import CreatePrivateRoomModal from "../utility/CreatePrivateRoomModal";
import JoinPrivateRoomModal from "../utility/JoinPrivateRoomModal";
import ProfilePage from "../utility/ProfilePage";
import SettingsPage from "../utility/SettingsPage";
import { removeCachedAttachment } from "../lib/attachmentCache";
import {
  currentSessionToken,
  isFirebaseToken,
  reportUnauthorized,
  sessionIsInvalid,
} from "../lib/sessionToken";
import {
  clearCachedHistory,
  getCachedHistory,
  removeCachedHistory,
  saveCachedHistory,
} from "../lib/historyCache";
import ContactPage from "../utility/ContactPage";
import ConfirmationDialog from "../utility/ConfirmationDialog";
import RoomMemberPage from "../utility/RoomMemberPage";
import Modal from "../utility/Modal";
import Avatar from "../utility/Avatar";
import RoomIcon from "../utility/RoomIcon";
import DirectMessageModal from "../utility/DirectMessageModal";
import ForwardMessageModal from "../utility/ForwardMessageModal";
import PrivateRoomPage from "../utility/PrivateRoomPage";
import { startPushNotifications } from "../lib/pushNotifications";
import { chatTitle } from "../lib/chatTitle";
import { useMessageClipboard } from "../lib/useMessageClipboard";

const APP_TITLE = "Whisper";

const deletedPlaceholder = (message) => ({
  _id: message._id,
  room: message.room,
  user: message.user,
  userId: message.userId,
  timestamp: message.timestamp,
  deleted: true,
});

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
  toggleTheme,
  themeMode,
  setThemeMode,
  fontSizeMode,
  setFontSizeMode,
  onCheckUpdate,
  onLogout,
}) {
  const confirm = useConfirm();
  const tapHaptic = () => {
    if (Capacitor.isNativePlatform()) Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
    else { try { navigator.vibrate?.(8); } catch { /* Haptics are optional. */ } }
  };
  const username = user?.username || "";
  const displayName = user?.displayName || username || "there";

  const [messages, setMessages] = useState([]);
  const [messageSelection, setMessageSelection] = useState(null);
  const messageActionsRef = useRef(null);
  const composerInputRef = useRef(null);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [historyLoadError, setHistoryLoadError] = useState("");
  const [roomsLoadError, setRoomsLoadError] = useState("");
  const [chatSearchOpen, setChatSearchOpen] = useState(false);
  const [chatSearch, setChatSearch] = useState("");
  const [rooms, setRooms] = useState(() => {
    const cached = readCache("whisperRooms", []);
    return Array.isArray(cached)
      ? cached.filter((room) => room.isDirect || room.isPrivate)
      : [];
  });
  const [homeFilter, setHomeFilter] = useState("all");
  const homeFilterStorageKey = `whisperHomeFilters:${user?.id || "local"}`;
  const [homeFilterLists, setHomeFilterLists] = useState(() => {
    const saved = readCache(homeFilterStorageKey, []);
    return Array.isArray(saved) ? saved.filter((item) => item?.id && item?.name) : [];
  });
  const [createHomeFilterOpen, setCreateHomeFilterOpen] = useState(false);
  const [filterActionId, setFilterActionId] = useState("");
  const [filterActionPosition, setFilterActionPosition] = useState({ left: 0, top: 0 });
  const [filterActionBusy, setFilterActionBusy] = useState(false);
  const filterLongPressTimerRef = useRef(null);
  const filterLongPressedRef = useRef(false);
  const filterBarRef = useRef(null);
  const [homeSearchOpen, setHomeSearchOpen] = useState(false);
  const [searchMessageTarget, setSearchMessageTarget] = useState(null);
  const searchKeyboardVisible = useRef(false);
  const [roomPreviews, setRoomPreviews] = useState(() =>
    Object.fromEntries(
      rooms
        .filter((room) => room.preview)
        .map((room) => [room.name, room.preview]),
    ),
  );
  const [currentRoom, setCurrentRoom] = useState("");
  const [showCreate, setShowCreate] = useState(false);
  const [showJoinPrivate, setShowJoinPrivate] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [settingsSection, setSettingsSection] = useState("");
  const [showProfile, setShowProfile] = useState(false);
  const [showDirectMessage, setShowDirectMessage] = useState(false);
  const [quickActionsOpen, setQuickActionsOpen] = useState(false);
  const quickActionsRef = useRef(null);
  const [directUsername, setDirectUsername] = useState("");
  const [directLookup, setDirectLookup] = useState(null);
  const [messageRequests, setMessageRequests] = useState([]);
  const [requestsLoading, setRequestsLoading] = useState(false);
  const [requestsError, setRequestsError] = useState("");
  const [requestBusy, setRequestBusy] = useState("");
  const [privateRoomPage, setPrivateRoomPage] = useState("");
  const [presence, setPresence] = useState({});
  const [lastSeen, setLastSeen] = useState({});
  const [typingUsers, setTypingUsers] = useState({});
  useEffect(() => {
    const timers = new Map();
    const remove = (source) => {
      clearTimeout(timers.get(source));
      timers.delete(source);
      setTypingUsers((previous) => {
        if (!previous[source]) return previous;
        const next = { ...previous };
        delete next[source];
        return next;
      });
    };
    const onTyping = (event) => {
      if (
        !event ||
        event.room !== currentRoom ||
        !event.source ||
        !event.userId ||
        !event.username
      )
        return;
      if (!event.active) return remove(event.source);
      clearTimeout(timers.get(event.source));
      setTypingUsers((previous) => ({
        ...previous,
        [event.source]: { userId: event.userId, username: event.username },
      }));
      timers.set(
        event.source,
        setTimeout(() => remove(event.source), 5000),
      );
    };
    const onDisconnect = () => {
      timers.forEach(clearTimeout);
      timers.clear();
      setTypingUsers({});
    };
    setTypingUsers({});
    socket.on("typing", onTyping);
    socket.on("disconnect", onDisconnect);
    return () => {
      socket.off("typing", onTyping);
      socket.off("disconnect", onDisconnect);
      timers.forEach(clearTimeout);
    };
  }, [currentRoom]);
  const [notifications, setNotifications] = useState([]);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [notificationTab, setNotificationTab] = useState("activity");
  const [profiles, setProfiles] = useState(() =>
    readCache("whisperProfiles", {}),
  );
  const [viewProfileId, setViewProfileId] = useState(null);
  const [groupMember, setGroupMember] = useState(null);
  const [editingMessage, setEditingMessage] = useState(null);
  const [replyingTo, setReplyingTo] = useState(null);
  const [forwardingMessage, setForwardingMessage] = useState(null);
  const clipboard = useMessageClipboard(user?.id, token);
  const [forwardBusy, setForwardBusy] = useState(false);
  const forwardIdsRef = useRef(new Map());
  const deletingRoomRef = useRef(false);
  const [clearHistoryTarget, setClearHistoryTarget] = useState(null);
  const [selectedHomeChatNames, setSelectedHomeChatNames] = useState([]);
  const [pendingChatPreferences, setPendingChatPreferences] = useState({});
  const [deletingChatForMe, setDeletingChatForMe] = useState(false);
  const [deleteHistoryTarget, setDeleteHistoryTarget] = useState(null);
  const [deletingHistory, setDeletingHistory] = useState(false);
  const [roomConfirmation, setRoomConfirmation] = useState(null);
  const [confirmingRoomAction, setConfirmingRoomAction] = useState(false);
  const [roomConfirmationError, setRoomConfirmationError] = useState("");

  const roomRef = useRef("");
  const tokenRef = useRef(token);
  const requestedProfiles = useRef(new Set());
  const accountRef = useRef(null);
  const notificationsRef = useRef(null);

  // Always-fresh values for socket handlers (they are registered only once).
  const privateRoomPageRef = useRef("");
  const showProfileRef = useRef(false);
  const roomsRef = useRef([]);
  const mutedRoomsRef = useRef(new Set(user?.mutedRooms || []));
  const profilesRef = useRef({});
  const loadRoomsRef = useRef(() => {});
  const loadRequestsRef = useRef(() => {});
  const requestsSequenceRef = useRef(0);
  const seenNotices = useRef(new Set());
  const enterRoomRef = useRef(() => {});
  const homeLongPress = useRef({ timer: null, fired: false });
  const historyVersionRef = useRef({});
  const historyCacheRef = useRef(new Map());
  const storageCacheRef = useRef({ files: null, savedAt: 0, revision: 0 });
  useEffect(() => () => historyCacheRef.current.clear(), [user?.id]);
  const historyGenerationRef = useRef(0);
  const pendingChatPreferencesRef = useRef(new Map());
  const receivedMessagesRef = useRef({ sequence: 0, versions: {} });
  const pendingMessagesRef = useRef(new Map());
  const roomsRetryTimerRef = useRef(null);
  const roomsLoadSequenceRef = useRef(0);
  const roomsRetryCountRef = useRef(0);
  const historyRetryTimerRef = useRef(null);
  const historyLoadSequenceRef = useRef(0);
  const retryHistoryRef = useRef(() => {});
  const roomDetailsCacheRef = useRef(new Map());
  const roomDetailsPendingRef = useRef(new Map());
  const roomDetailsVersionsRef = useRef(new Map());
  const memberOpenSequenceRef = useRef(0);

  roomRef.current = currentRoom;
  tokenRef.current = token;
  privateRoomPageRef.current = privateRoomPage;
  showProfileRef.current =
    showProfile || accountOpen || Boolean(viewProfileId) || homeSearchOpen;
  roomsRef.current = rooms;
  profilesRef.current = profiles;

  const getRoomDetails = useCallback(
    async function getDetails(name) {
      const cached = roomDetailsCacheRef.current.get(name);
      if (cached) return cached;
      const version = roomDetailsVersionsRef.current.get(name) || 0;
      const pending = roomDetailsPendingRef.current.get(name);
      if (pending?.version === version) return pending.promise;
      const promise = apiFetch(
        `/api/rooms/${encodeURIComponent(name)}/details`,
        { token },
      )
        .then((data) => {
          if ((roomDetailsVersionsRef.current.get(name) || 0) !== version)
            return getDetails(name);
          roomDetailsCacheRef.current.set(name, data.room);
          return data.room;
        })
        .finally(() => {
          if (roomDetailsPendingRef.current.get(name)?.promise === promise)
            roomDetailsPendingRef.current.delete(name);
        });
      roomDetailsPendingRef.current.set(name, { version, promise });
      return promise;
    },
    [token],
  );

  useEffect(() => {
    roomDetailsCacheRef.current.clear();
    roomDetailsPendingRef.current.clear();
    roomDetailsVersionsRef.current.clear();
  }, [token]);

  const loadRequests = useCallback(async () => {
    if (!token) return;
    const sequence = ++requestsSequenceRef.current;
    setRequestsLoading(true);
    try {
      const data = await apiFetch("/api/rooms/requests", { token });
      if (sequence === requestsSequenceRef.current) {
        setMessageRequests(data.requests || []);
        setRequestsError("");
      }
    } catch (error) {
      if (sequence === requestsSequenceRef.current)
        setRequestsError(error.message || "Couldn't load requests.");
    } finally {
      if (sequence === requestsSequenceRef.current) setRequestsLoading(false);
    }
  }, [token]);
  loadRequestsRef.current = loadRequests;

  const refreshOpenHistory = useCallback((room) => {
    const version = historyVersionRef.current[room] || 0;
    const sequence = receivedMessagesRef.current.sequence;
    const requestSequence = ++historyLoadSequenceRef.current;
    apiFetch(`/api/messages/getMessages/${encodeURIComponent(room)}`, {
      token: tokenRef.current,
    })
      .then((data) => {
        if (
          requestSequence === historyLoadSequenceRef.current &&
          roomRef.current === room &&
          (historyVersionRef.current[room] || 0) === version
        ) {
          clearTimeout(historyRetryTimerRef.current);
          setHistoryLoadError("");
          setLoadingMessages(false);
          setMessages((previous) => {
            const ids = new Set(data.map((message) => String(message._id)));
            data.forEach((message) => {
              if (
                message.clientMessageId &&
                pendingMessagesRef.current.has(message.clientMessageId) &&
                String(message.userId) ===
                  String(
                    pendingMessagesRef.current.get(message.clientMessageId)
                      .userId,
                  )
              )
                pendingMessagesRef.current.delete(message.clientMessageId);
            });
            const arrivedDuringRequest = previous.filter(
              (message) =>
                !ids.has(String(message._id)) &&
                (receivedMessagesRef.current.versions[String(message._id)] ||
                  0) > sequence,
            );
            const pending = [...pendingMessagesRef.current.values()].filter(
              (message) =>
                message.room === room &&
                !ids.has(String(message._id)) &&
                !data.some(
                  (item) => item.clientMessageId === message.clientMessageId,
                ),
            );
            return [
              ...data,
              ...arrivedDuringRequest.filter(
                (message) =>
                  !pending.some(
                    (item) => item.clientMessageId === message.clientMessageId,
                  ),
              ),
              ...pending,
            ];
          });
        }
      })
      .catch((error) => {
        if (
          requestSequence !== historyLoadSequenceRef.current ||
          roomRef.current !== room
        )
          return;
        setLoadingMessages(false);
        if (error.status === 401) return;
        setHistoryLoadError(
          isRetryable(error)
            ? "Messages couldn't sync. Retrying…"
            : error.message || "Couldn't load messages.",
        );
        if (isRetryable(error)) {
          clearTimeout(historyRetryTimerRef.current);
          historyRetryTimerRef.current = setTimeout(
            () => retryHistoryRef.current(),
            5000,
          );
        }
      });
  }, []);

  const applySharedHistoryDeleted = useCallback(
    (room) => {
      if (!room) return;
      storageCacheRef.current.files = null;
      storageCacheRef.current.revision++;
      historyCacheRef.current.delete(room);
      removeCachedHistory(user?.id, room);
      historyGenerationRef.current++;
      historyVersionRef.current[room] =
        (historyVersionRef.current[room] || 0) + 1;
      setRoomPreviews((previous) => {
        const next = { ...previous };
        delete next[room];
        return next;
      });
      setRooms((previous) =>
        previous.map((item) =>
          item.name === room
            ? { ...item, preview: null, unreadCount: 0 }
            : item,
        ),
      );
      setNotifications((previous) =>
        previous.filter((item) => item.room !== room),
      );
      if (roomRef.current === room) {
        receivedMessagesRef.current.versions = {};
        setMessages([]);
        setEditingMessage(null);
        setReplyingTo(null);
        refreshOpenHistory(room);
      }
      loadRoomsRef.current();
    },
    [refreshOpenHistory, user?.id],
  );

  // Marks the open room as read, but only while the chat is really on screen
  // (tab visible, not on the room-details or profile page).
  const markCurrentRoomRead = useCallback(() => {
    const room = roomRef.current;

    if (
      !room ||
      document.hidden ||
      privateRoomPageRef.current ||
      showProfileRef.current
    ) {
      return;
    }

    socket.emit("markRead", { room });

    setNotifications((previous) =>
      previous.some((item) => item.room === room)
        ? previous.filter((item) => item.room !== room)
        : previous,
    );

    setRooms((previous) =>
      previous.some((item) => item.name === room && item.unreadCount)
        ? previous.map((item) =>
            item.name === room ? { ...item, unreadCount: 0 } : item,
          )
        : previous,
    );
  }, []);

  useEffect(() => {
    setEditingMessage(null);
    setReplyingTo(null);
    setChatSearchOpen(false);
    setChatSearch("");
  }, [currentRoom]);

  useEffect(() => {
    const handlePointerDown = (event) => {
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
    /**
     * One entry point for every incoming notification
     * (direct messages and private rooms).
     *
     * notice: { id?, messageId?, room, title?, text?, senderName?, userId? }
     */
    const pushNotification = (notice) => {
      if (!notice?.room) return;

      // Never notify about our own messages.
      if (notice.userId && String(notice.userId) === String(user?.id)) return;

      // Ignore duplicates (the same message may arrive through two events).
      const key = String(notice.messageId || notice.id || "");
      if (key) {
        if (seenNotices.current.has(key)) return;
        seenNotices.current.add(key);
        if (seenNotices.current.size > 300) {
          seenNotices.current = new Set([...seenNotices.current].slice(-150));
        }
      }

      const inThisRoom = notice.room === roomRef.current;
      const chatVisible =
        inThisRoom &&
        !privateRoomPageRef.current &&
        !showProfileRef.current &&
        !document.hidden;

      // The user is already looking at this conversation.
      if (chatVisible) return;

      const room = roomsRef.current.find((item) => item.name === notice.room);
      const muted = mutedRoomsRef.current.has(notice.room);
      const isAndroidApp = Capacitor.getPlatform() === "android";
      const directNotice = room ? room.isDirect : notice.kind !== "room";
      const title = chatTitle({
        displayName:
          room?.displayName ||
          (directNotice ? notice.senderName || notice.title : notice.roomTitle),
        peerUsername: room?.peerUsername,
        isPrivate: !directNotice,
      });
      const body = notice.text || "Sent you a message";
      const text = isAndroidApp
        ? "New message"
        : notice.senderName && !directNotice
          ? `${notice.senderName}: ${body}`
          : body;

      // One entry per room, with a running count.
      if (!muted)
        setNotifications((previous) => {
          const existing = previous.find((item) => item.room === notice.room);

          return [
            {
              id: notice.room,
              room: notice.room,
              title,
              text,
              count: (existing?.count || 0) + 1,
              at: Date.now(),
            },
            ...previous.filter((item) => item.room !== notice.room),
          ].slice(0, 20);
        });

      // Instant unread badge in the sidebar; refresh the list if the room is unknown.
      if (!inThisRoom) {
        if (room) {
          setRooms((previous) =>
            previous.map((item) =>
              item.name === notice.room
                ? { ...item, unreadCount: (item.unreadCount || 0) + 1 }
                : item,
            ),
          );
        } else {
          loadRoomsRef.current();
        }
      }

      if (muted) return;

      notify.message(`${title}: ${text}`.slice(0, 140), {
        toastId: `message-${notice.room}`,
        action: {
          label: "Open",
          onClick: () => enterRoomRef.current(notice.room),
        },
      });

      // System notification when the tab is in the background.
      if (
        !isAndroidApp &&
        document.hidden &&
        typeof Notification !== "undefined" &&
        Notification.permission === "granted"
      ) {
        try {
          const system = new Notification(title, {
            body: text,
            tag: `room-${notice.room}`,
            icon: logo,
          });

          system.onclick = () => {
            window.focus();
            enterRoomRef.current(notice.room);
            system.close();
          };
        } catch {
          /* system notifications are optional */
        }
      }
    };

    const onMessage = (message) => {
      if (message?.attachment?.id || message?.voice?.id) {
        storageCacheRef.current.files = null;
        storageCacheRef.current.revision++;
      }
      if (message?.room) historyCacheRef.current.delete(message.room);
      if (!message?._id) return;

      if (message.room === roomRef.current) {
        receivedMessagesRef.current.sequence++;
        receivedMessagesRef.current.versions[String(message._id)] =
          receivedMessagesRef.current.sequence;
        if (
          message.clientMessageId &&
          String(message.userId) === String(user?.id)
        )
          pendingMessagesRef.current.delete(message.clientMessageId);
        setMessages((previous) => {
          const index = previous.findIndex(
            (item) =>
              item._id === message._id ||
              (item.pendingState &&
                item.clientMessageId === message.clientMessageId &&
                String(message.userId) === String(user?.id)),
          );
          if (index < 0) return [...previous, message];
          return previous.map((item, i) => (i === index ? message : item));
        });

        if (String(message.userId) !== String(user?.id)) {
          socket.emit("messageReceived", { messageId: message._id });

          // Read only if the person can actually see the chat right now.
          if (
            !document.hidden &&
            !privateRoomPageRef.current &&
            !showProfileRef.current
          ) {
            socket.emit("markRead", { room: message.room });
          }
        }
      }

      setRoomPreviews((previous) => {
        const existing = previous[message.room];
        const incomingAt = new Date(message.timestamp || Date.now()).getTime();
        const existingAt = new Date(existing?.timestamp || 0).getTime();
        if (existing && existingAt > incomingAt) return previous;

        return {
          ...previous,
          [message.room]: {
            text:
              message.text ||
              (message.attachment
                ? message.attachment.mimeType?.startsWith("image/")
                  ? "📷 Photo"
                  : `📎 ${message.attachment.name}`
                : ""),
            voice: Boolean(message.voice?.id),
            sender: message.user || "",
            senderId: message.userId,
            timestamp: message.timestamp || new Date().toISOString(),
          },
        };
      });

      // A new message revives a chat that this user previously cleared.
      setRooms((previous) =>
        previous.map((room) =>
          room.name === message.room && room.historyCleared
            ? { ...room, historyCleared: false }
            : room,
        ),
      );

      // Also covers rooms the server broadcasts to us while we are not looking at them.
      pushNotification({
        id: message._id,
        messageId: message._id,
        room: message.room,
        userId: message.userId,
        senderName:
          profilesRef.current[String(message.userId)]?.displayName ||
          message.user ||
          "",
        text:
          message.text ||
          (message.voice
            ? "🎤 Voice message"
            : message.attachment
              ? message.attachment.mimeType?.startsWith("image/")
                ? "📷 Photo"
                : `📎 ${message.attachment.name}`
              : ""),
      });
    };

    const onMessageUpdated = (message) => {
      if (message?.room) historyCacheRef.current.delete(message.room);
      setMessages((previous) =>
        previous.map((item) => {
          if (item._id !== message._id) return item;
          if (
            (item.deleted && !message.deleted) ||
            (Number.isInteger(item.__v) &&
              Number.isInteger(message.__v) &&
              item.__v > message.__v)
          )
            return item;
          return message;
        }),
      );
    };

    const onMessageDeleted = (message) => {
      storageCacheRef.current.files = null;
      storageCacheRef.current.revision++;
      if (message?.room) historyCacheRef.current.delete(message.room);
      if (message?.room) removeCachedHistory(user?.id, message.room);
      setMessages((previous) =>
        previous.map((item) =>
          item._id === message._id
            ? message
            : String(item.replyTo?.id) === String(message._id)
              ? {
                  ...item,
                  replyTo: {
                    ...item.replyTo,
                    user: "",
                    text: "Message deleted",
                  },
                }
              : item,
        ),
      );
      historyGenerationRef.current++;
      setRoomPreviews((previous) => {
        const next = { ...previous };
        delete next[message.room];
        return next;
      });
      loadRoomsRef.current();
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

    // Direct messages and room messages share one handler.
    const onIncomingNotice = (notice) => {
      storageCacheRef.current.files = null;
      storageCacheRef.current.revision++;
      if (notice?.room) historyCacheRef.current.delete(notice.room);
      if (
        roomsRef.current.find((room) => room.name === notice?.room)
          ?.historyCleared
      )
        loadRoomsRef.current();
      if (notice?.room)
        setRoomPreviews((previous) => {
          const timestamp = notice.timestamp || new Date().toISOString();
          if (
            previous[notice.room] &&
            new Date(previous[notice.room].timestamp) > new Date(timestamp)
          )
            return previous;
          return {
            ...previous,
            [notice.room]: {
              text: notice.text || "Message",
              sender: notice.senderName || "",
              senderId: notice.userId,
              timestamp,
            },
          };
        });
      pushNotification(notice);
    };

    const onRoomRead = ({ room }) => {
      setRooms((previous) =>
        previous.map((item) =>
          item.name === room ? { ...item, unreadCount: 0 } : item,
        ),
      );
      setNotifications((previous) =>
        previous.filter((item) => item.room !== room),
      );
    };

    const onProfileUpdated = (profile) => {
      setProfiles((previous) => ({
        ...previous,
        [String(profile.id)]: profile,
      }));
      loadRoomsRef.current();
    };

    const onAccountDeleted = ({ userId }) => {
      storageCacheRef.current.files = null;
      storageCacheRef.current.revision++;
      historyCacheRef.current.clear();
      clearCachedHistory(user?.id);
      for (const name of new Set([
        ...roomDetailsCacheRef.current.keys(),
        ...roomDetailsPendingRef.current.keys(),
      ]))
        roomDetailsVersionsRef.current.set(
          name,
          (roomDetailsVersionsRef.current.get(name) || 0) + 1,
        );
      roomDetailsCacheRef.current.clear();
      setGroupMember((previous) =>
        String(previous?.id) === String(userId) ? null : previous,
      );
      setProfiles((previous) => {
        const next = { ...previous };
        delete next[String(userId)];
        return next;
      });
      const removedDirect = roomsRef.current.filter(
        (room) => room.isDirect && String(room.peerId) === String(userId),
      );
      const removedNames = new Set(removedDirect.map((room) => room.name));
      setRooms((previous) =>
        previous.filter((room) => !removedNames.has(room.name)),
      );
      setViewProfileId((previous) =>
        String(previous) === String(userId) ? null : previous,
      );
      if (removedNames.has(roomRef.current)) {
        socket.emit("leaveRoom", roomRef.current);
        setCurrentRoom("");
        setPrivateRoomPage("");
        setEditingMessage(null);
      }
      setMessages((previous) => {
        if (removedNames.has(roomRef.current)) return [];
        const removedIds = new Set(
          previous
            .filter(
              (message) =>
                String(message.userId) === String(userId) ||
                String(message.originUserId) === String(userId) ||
                (message.systemTargets || []).some(
                  (id) => String(id) === String(userId),
                ),
            )
            .map((message) => String(message._id)),
        );
        return previous
          .filter((message) => !removedIds.has(String(message._id)))
          .map((message) =>
            removedIds.has(String(message.replyTo?.id))
              ? { ...message, replyTo: undefined }
              : message,
          );
      });
      setRoomPreviews({});
      setNotifications((previous) =>
        previous.filter((notice) => String(notice.userId) !== String(userId)),
      );
      setReplyingTo(null);
      loadRoomsRef.current();
      loadRequestsRef.current();
      const room = roomRef.current;
      if (room && !removedNames.has(room))
        apiFetch(`/api/messages/getMessages/${encodeURIComponent(room)}`, {
          token: tokenRef.current,
        })
          .then((data) => {
            if (roomRef.current === room) setMessages(data);
          })
          .catch(() => {});
    };
    const onHistoryDeleted = ({ room }) => applySharedHistoryDeleted(room);
    const onMessageHidden = ({ messageId, room }) => {
      storageCacheRef.current.files = null;
      storageCacheRef.current.revision++;
      historyCacheRef.current.delete(room);
      removeCachedHistory(user?.id, room);
      historyVersionRef.current[room] =
        (historyVersionRef.current[room] || 0) + 1;
      historyGenerationRef.current++;
      if (roomRef.current === room) {
        setMessages((previous) =>
          previous.map((message) =>
            String(message._id) === messageId
              ? deletedPlaceholder(message)
              : String(message.replyTo?.id) === messageId
                ? {
                    ...message,
                    replyTo: {
                      ...message.replyTo,
                      user: "",
                      text: "Message deleted",
                    },
                  }
                : message,
          ),
        );
        refreshOpenHistory(room);
      }
      setRoomPreviews((previous) => {
        const next = { ...previous };
        delete next[room];
        return next;
      });
      loadRoomsRef.current();
    };
    const onChatPreferencesUpdated = ({
      room,
      pinned,
      muted,
      deleted,
      cleared,
    }) => {
      if (deleted || cleared) {
        storageCacheRef.current.files = null;
        storageCacheRef.current.revision++;
      }
      if (deleted || cleared) {
        historyCacheRef.current.delete(room);
        removeCachedHistory(user?.id, room);
      }
      historyGenerationRef.current++;
      const pendingPinned = pendingChatPreferencesRef.current.has(
        JSON.stringify([room, "pinned"]),
      );
      const pendingMuted = pendingChatPreferencesRef.current.has(
        JSON.stringify([room, "muted"]),
      );
      if (!pendingMuted && muted === true) mutedRoomsRef.current.add(room);
      if (!pendingMuted && muted === false) mutedRoomsRef.current.delete(room);
      setRooms((previous) =>
        previous.map((item) =>
          item.name === room
            ? {
                ...item,
                ...(!pendingPinned &&
                  typeof pinned === "boolean" && { pinned }),
                ...(!pendingMuted && typeof muted === "boolean" && { muted }),
                ...(cleared && {
                  historyCleared: false,
                  preview: null,
                  unreadCount: 0,
                }),
                ...(deleted && {
                  historyCleared: true,
                  pinned: false,
                  preview: null,
                  unreadCount: 0,
                }),
              }
            : item,
        ),
      );
      if ((!pendingMuted && muted) || deleted || cleared)
        setNotifications((previous) =>
          previous.filter((item) => item.room !== room),
        );
      if (cleared) {
        historyVersionRef.current[room] =
          (historyVersionRef.current[room] || 0) + 1;
        setRoomPreviews((previous) => {
          const next = { ...previous };
          delete next[room];
          return next;
        });
        if (roomRef.current === room) {
          setMessages([]);
          setEditingMessage(null);
          setReplyingTo(null);
          refreshOpenHistory(room);
        }
      }
      if (deleted) {
        historyVersionRef.current[room] =
          (historyVersionRef.current[room] || 0) + 1;
        setRoomPreviews((previous) => {
          const next = { ...previous };
          delete next[room];
          return next;
        });
        if (roomRef.current === room) {
          socket.emit("leaveRoom", room);
          setCurrentRoom("");
          setMessages([]);
          setPrivateRoomPage("");
          setEditingMessage(null);
          setReplyingTo(null);
        }
      }
      loadRoomsRef.current();
    };
    const onMessageRequestsUpdated = () => {
      loadRequestsRef.current();
      loadRoomsRef.current();
    };
    const onRoomPermissionsUpdated = ({ room } = {}) => {
      if (room) historyCacheRef.current.delete(room);
      if (room) {
        roomDetailsCacheRef.current.delete(room);
        roomDetailsVersionsRef.current.set(
          room,
          (roomDetailsVersionsRef.current.get(room) || 0) + 1,
        );
      }
      loadRoomsRef.current();
    };
    const onDirectBlockUpdated = () => loadRoomsRef.current();
    const onRoomRemoved = ({ room }) => {
      storageCacheRef.current.files = null;
      storageCacheRef.current.revision++;
      historyCacheRef.current.delete(room);
      removeCachedHistory(user?.id, room);
      if (roomRef.current === room) {
        setCurrentRoom("");
        setMessages([]);
        setPrivateRoomPage("");
        setViewProfileId(null);
      }
      loadRoomsRef.current();
      notify.info("You were removed. Rejoin with the group ID and password.", {
        title: "Removed from group",
      });
    };
    const onRoomLeft = ({ room }) => {
      storageCacheRef.current.files = null;
      storageCacheRef.current.revision++;
      historyCacheRef.current.delete(room);
      removeCachedHistory(user?.id, room);
      if (roomRef.current === room) {
        setCurrentRoom("");
        setMessages([]);
        setPrivateRoomPage("");
        setViewProfileId(null);
      }
      setRooms((previous) => previous.filter((item) => item.name !== room));
      loadRoomsRef.current();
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
    socket.on("directNotification", onIncomingNotice);
    socket.on("roomNotification", onIncomingNotice);
    socket.on("roomRead", onRoomRead);
    socket.on("userPresence", onPresence);
    socket.on("presenceSnapshot", onPresenceSnapshot);
    socket.on("profileUpdated", onProfileUpdated);
    socket.on("accountDeleted", onAccountDeleted);
    socket.on("historyDeleted", onHistoryDeleted);
    socket.on("messageHidden", onMessageHidden);
    socket.on("messageRequestsUpdated", onMessageRequestsUpdated);
    socket.on("roomPermissionsUpdated", onRoomPermissionsUpdated);
    socket.on("directBlockUpdated", onDirectBlockUpdated);
    socket.on("roomRemoved", onRoomRemoved);
    socket.on("roomLeft", onRoomLeft);
    socket.on("chatPreferencesUpdated", onChatPreferencesUpdated);

    return () => {
      socket.off("message", onMessage);
      socket.off("messageUpdated", onMessageUpdated);
      socket.off("messageDeleted", onMessageDeleted);
      socket.off("messageRead", onMessageRead);
      socket.off("messageDelivered", onMessageDelivered);
      socket.off("directNotification", onIncomingNotice);
      socket.off("roomNotification", onIncomingNotice);
      socket.off("roomRead", onRoomRead);
      socket.off("userPresence", onPresence);
      socket.off("presenceSnapshot", onPresenceSnapshot);
      socket.off("profileUpdated", onProfileUpdated);
      socket.off("accountDeleted", onAccountDeleted);
      socket.off("historyDeleted", onHistoryDeleted);
      socket.off("messageHidden", onMessageHidden);
      socket.off("messageRequestsUpdated", onMessageRequestsUpdated);
      socket.off("roomPermissionsUpdated", onRoomPermissionsUpdated);
      socket.off("directBlockUpdated", onDirectBlockUpdated);
      socket.off("roomRemoved", onRoomRemoved);
      socket.off("roomLeft", onRoomLeft);
      socket.off("chatPreferencesUpdated", onChatPreferencesUpdated);
    };
  }, [user?.id, applySharedHistoryDeleted, refreshOpenHistory]);

  useEffect(() => {
    let authenticationFailures = 0;
    const onConnect = () => {
      storageCacheRef.current.files = null;
      storageCacheRef.current.revision++;
      for (const name of new Set([
        ...roomDetailsCacheRef.current.keys(),
        ...roomDetailsPendingRef.current.keys(),
      ])) {
        roomDetailsVersionsRef.current.set(
          name,
          (roomDetailsVersionsRef.current.get(name) || 0) + 1,
        );
      }
      roomDetailsCacheRef.current.clear();
      authenticationFailures = 0;
      loadRoomsRef.current();
      loadRequestsRef.current();
      if (roomRef.current) {
        socket.emit("joinRoom", roomRef.current);
        refreshOpenHistory(roomRef.current);
      }
    };

    const onConnectError = async (error) => {
      if (/authentication/i.test(error?.message || "")) {
        const failedToken = socket.auth?.token;
        if (!isFirebaseToken(failedToken) || authenticationFailures++ > 0) {
          reportUnauthorized(failedToken);
          return;
        }
        try {
          const refreshed = await currentSessionToken(failedToken, true);
          if (!refreshed) {
            reportUnauthorized(failedToken);
            return;
          }
          if (socket.auth?.token !== failedToken) return;
          socket.auth = { token: refreshed };
          socket.connect();
        } catch (refreshError) {
          if (sessionIsInvalid(refreshError)) reportUnauthorized(failedToken);
          else authenticationFailures = 0; // Retry when the device is back online.
        }
        return;
      }

      // Socket.IO retries temporary connection failures silently.
    };

    const onAppError = ({ message } = {}) =>
      notify.error(message || "Something went wrong. Please try again.", {
        title: "Action failed",
        toastId: "socket-action-error",
      });

    const reconnect = () => {
      if (!document.hidden && !socket.connected) {
        authenticationFailures = 0;
        socket.connect();
      }
    };
    document.addEventListener("visibilitychange", reconnect);
    window.addEventListener("online", reconnect);

    socket.on("connect", onConnect);
    socket.on("connect_error", onConnectError);
    socket.on("appError", onAppError);

    return () => {
      socket.off("connect", onConnect);
      socket.off("connect_error", onConnectError);
      socket.off("appError", onAppError);
      document.removeEventListener("visibilitychange", reconnect);
      window.removeEventListener("online", reconnect);
    };
  }, [refreshOpenHistory]);

  useEffect(() => {
    if (!token) return;

    const onSessionRevoked = () => reportUnauthorized(tokenRef.current);
    socket.on("sessionRevoked", onSessionRevoked);
    socket.auth = { token };
    socket.connect();

    return () => {
      socket.off("sessionRevoked", onSessionRevoked);
      socket.disconnect();
    };
  }, [token]);

  const loadRooms = useCallback(
    function load() {
      clearTimeout(roomsRetryTimerRef.current);
      const requestSequence = ++roomsLoadSequenceRef.current;
      const generation = historyGenerationRef.current;
      return apiFetch("/api/rooms", { token })
        .then((data) => {
          if (
            requestSequence === roomsLoadSequenceRef.current &&
            historyGenerationRef.current === generation
          ) {
            const merged = data.map((room) => {
              const pinned = pendingChatPreferencesRef.current.get(
                JSON.stringify([room.name, "pinned"]),
              );
              const muted = pendingChatPreferencesRef.current.get(
                JSON.stringify([room.name, "muted"]),
              );
              return {
                ...room,
                ...(pinned && { pinned: pinned.value }),
                ...(muted && { muted: muted.value }),
              };
            });
            mutedRoomsRef.current = new Set(
              merged.filter((room) => room.muted).map((room) => room.name),
            );
            setRooms(merged);
            roomsRetryCountRef.current = 0;
            setRoomsLoadError("");
          }
        })
        .catch((error) => {
          if (
            requestSequence !== roomsLoadSequenceRef.current ||
            error.status === 401
          )
            return;
          setRoomsLoadError(
            isRetryable(error) && roomsRef.current.length
              ? ""
              : "Couldn't load chats.",
          );
          if (isRetryable(error)) {
            const delay = Math.min(
              30000,
              5000 * 2 ** Math.min(roomsRetryCountRef.current++, 3),
            );
            roomsRetryTimerRef.current = setTimeout(load, delay);
          }
        });
    },
    [token],
  );

  loadRoomsRef.current = loadRooms;

  useEffect(() => {
    const sequenceRef = roomsLoadSequenceRef;
    const retryTimerRef = roomsRetryTimerRef;
    loadRooms();
    return () => {
      sequenceRef.current++;
      clearTimeout(retryTimerRef.current);
    };
  }, [loadRooms]);

  useEffect(() => {
    loadRequests();
  }, [loadRequests]);

  useEffect(() => {
    if (!token) return;

    apiFetch("/api/users/me", { token })
      .then((data) => data?.user && onProfileChange?.(data.user))
      .catch(() => {});
  }, [token, onProfileChange]);

  useEffect(() => {
    writeCache("whisperProfiles", profiles);
  }, [profiles]);

  useEffect(() => {
    writeCache("whisperRooms", rooms);
  }, [rooms]);

  useEffect(() => {
    const previews = Object.fromEntries(
      rooms
        .filter((room) => room.preview)
        .map((room) => [room.name, room.preview]),
    );
    if (Object.keys(previews).length)
      setRoomPreviews((previous) => {
        const next = { ...previous };
        for (const [room, preview] of Object.entries(previews))
          if (
            !next[room] ||
            new Date(preview.timestamp) >= new Date(next[room].timestamp)
          )
            next[room] = preview;
        return next;
      });
  }, [rooms]);

  // Total unread in the browser tab title.
  useEffect(() => {
    const total = rooms.reduce((sum, room) => sum + (room.unreadCount || 0), 0);
    document.title =
      total > 0 ? `(${total > 99 ? "99+" : total}) ${APP_TITLE}` : APP_TITLE;

    return () => {
      document.title = APP_TITLE;
    };
  }, [rooms]);

  const ensureProfiles = useCallback(
    (ids) => {
      const missing = [...new Set(ids.filter(Boolean).map(String))].filter(
        (id) => !requestedProfiles.current.has(id),
      );

      if (!missing.length || !token) return;

      missing.forEach((id) => requestedProfiles.current.add(id));

      for (let offset = 0; offset < missing.length; offset += 100) {
        const batch = missing.slice(offset, offset + 100);
        apiFetch(`/api/users/profiles?ids=${batch.join(",")}`, { token })
          .then(({ profiles: list }) =>
            setProfiles((previous) => ({
              ...previous,
              ...Object.fromEntries(
                list.map((item) => [String(item.id), item]),
              ),
            })),
          )
          .catch(() =>
            batch.forEach((id) => requestedProfiles.current.delete(id)),
          );
      }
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
      setHistoryLoadError("");
      return;
    }

    let cancelled = false;
    let retries = 0;
    const sequenceRef = historyLoadSequenceRef;
    const retryTimerRef = historyRetryTimerRef;
    const historyVersion = historyVersionRef.current[currentRoom] || 0;

    const cached = historyCacheRef.current.get(currentRoom);
    const persisted = getCachedHistory(user?.id, currentRoom);
    const cachedMessages =
      cached?.version === historyVersion ? cached.messages : persisted;
    const canUseCache = Array.isArray(cachedMessages);
    const waiting = [...pendingMessagesRef.current.values()].filter(
      (message) => message.room === currentRoom,
    );
    const initial = canUseCache
      ? cachedMessages.filter(
          (message) =>
            !waiting.some(
              (item) => item.clientMessageId === message.clientMessageId,
            ),
        )
      : [];
    setLoadingMessages(!canUseCache);
    setHistoryLoadError("");
    setMessages([...initial, ...waiting]);

    const loadHistory = () => {
      clearTimeout(historyRetryTimerRef.current);
      const requestSequence = ++historyLoadSequenceRef.current;
      const receivedSequence = receivedMessagesRef.current.sequence;
      const generation = historyGenerationRef.current;
      apiFetch(`/api/messages/getMessages/${encodeURIComponent(currentRoom)}`, {
        token,
      })
        .then((data) => {
          if (
            !cancelled &&
            requestSequence === historyLoadSequenceRef.current &&
            (historyVersionRef.current[currentRoom] || 0) === historyVersion
          ) {
            retries = 0;
            setHistoryLoadError("");
            const ids = new Set(
              data.map((message) => message.clientMessageId).filter(Boolean),
            );
            const pending = [...pendingMessagesRef.current.values()].filter(
              (message) =>
                message.room === currentRoom &&
                !ids.has(message.clientMessageId),
            );
            data.forEach((message) => {
              if (
                message.clientMessageId &&
                String(message.userId) === String(user?.id)
              )
                pendingMessagesRef.current.delete(message.clientMessageId);
            });
            setMessages((previous) => {
              const serverIds = new Set(
                data.map((message) => String(message._id)),
              );
              const arrived = previous.filter(
                (message) =>
                  !serverIds.has(String(message._id)) &&
                  (receivedMessagesRef.current.versions[String(message._id)] ||
                    0) > receivedSequence &&
                  !pending.some(
                    (item) => item.clientMessageId === message.clientMessageId,
                  ),
              );
              const next = [...data, ...arrived, ...pending];
              if (
                !cancelled &&
                requestSequence === historyLoadSequenceRef.current &&
                historyGenerationRef.current === generation &&
                (historyVersionRef.current[currentRoom] || 0) ===
                  historyVersion &&
                next.length <= 500
              ) {
                historyCacheRef.current.delete(currentRoom);
                historyCacheRef.current.set(currentRoom, {
                  messages: next,
                  savedAt: Date.now(),
                  version: historyVersion,
                });
                if (historyCacheRef.current.size > 10)
                  historyCacheRef.current.delete(
                    historyCacheRef.current.keys().next().value,
                  );
              }
              return next;
            });

            data
              .filter(
                (message) =>
                  !message.deleted &&
                  !message.system &&
                  message.userId &&
                  String(message.userId) !== String(user?.id) &&
                  !(message.deliveredTo || []).some(
                    (id) => String(id) === String(user?.id),
                  ),
              )
              .forEach((message) =>
                socket.emit("messageReceived", {
                  messageId: message._id,
                }),
              );
          }
        })
        .catch((error) => {
          if (
            !cancelled &&
            requestSequence === historyLoadSequenceRef.current &&
            error.status !== 401
          ) {
            if ([403, 404, 410].includes(error.status)) {
              historyCacheRef.current.delete(currentRoom);
              removeCachedHistory(user?.id, currentRoom);
              setMessages([]);
              loadRoomsRef.current();
            }
            setHistoryLoadError(
              isRetryable(error)
                ? "Messages couldn't sync. Retrying…"
                : error.message || "Couldn't load messages.",
            );
            if (isRetryable(error)) {
              const delay = Math.min(30000, 5000 * 2 ** Math.min(retries++, 3));
              historyRetryTimerRef.current = setTimeout(loadHistory, delay);
            }
          }
        })
        .finally(() => {
          if (!cancelled && requestSequence === historyLoadSequenceRef.current)
            setLoadingMessages(false);
        });
    };
    retryHistoryRef.current = loadHistory;
    loadHistory();

    return () => {
      cancelled = true;
      sequenceRef.current++;
      clearTimeout(retryTimerRef.current);
      retryHistoryRef.current = () => {};
    };
  }, [currentRoom, token, user?.id]);

  useEffect(() => {
    if (!currentRoom || loadingMessages || historyLoadError || !user?.id)
      return;
    const valid = messages.filter((message) => message.room === currentRoom);
    historyCacheRef.current.delete(currentRoom);
    historyCacheRef.current.set(currentRoom, {
      messages: valid,
      savedAt: Date.now(),
      version: historyVersionRef.current[currentRoom] || 0,
    });
    if (historyCacheRef.current.size > 20)
      historyCacheRef.current.delete(
        historyCacheRef.current.keys().next().value,
      );
    saveCachedHistory(user.id, currentRoom, valid);
  }, [currentRoom, messages, loadingMessages, historyLoadError, user?.id]);

  useEffect(() => {
    const active = rooms.find((room) => room.name === currentRoom);

    // Mark any room (direct, private or public) as read once it is on screen.
    if (active && currentRoom && active.unreadCount > 0) {
      markCurrentRoomRead();
    }

    if (socket.connected) {
      const peerIds = rooms
        .filter((room) => room.isDirect && room.peerId)
        .map((room) => room.peerId);

      socket.emit("getPresence", peerIds, (status) =>
        setPresence((previous) => ({ ...previous, ...status })),
      );
    }
  }, [currentRoom, rooms, markCurrentRoomRead]);

  // As soon as the chat is on screen (room opened, back from the room page,
  // tab focused again, new message while viewing) it counts as read:
  // the notification and unread badge clear automatically.
  useEffect(() => {
    markCurrentRoomRead();

    const onVisible = () => {
      if (!document.hidden) markCurrentRoomRead();
    };

    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);

    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, [
    currentRoom,
    privateRoomPage,
    showProfile,
    viewProfileId,
    accountOpen,
    homeSearchOpen,
    messages.length,
    markCurrentRoomRead,
  ]);

  const enterRoom = useCallback(
    (roomName) => {
      if (!roomName) return;
      setSelectedHomeChatNames([]);

      if (roomRef.current && roomRef.current !== roomName) {
        socket.emit("leaveRoom", roomRef.current);
      }

      socket.emit("joinRoom", roomName);
      const cached = historyCacheRef.current.get(roomName);
      const persisted = getCachedHistory(user?.id, roomName);
      const cachedMessages =
        cached?.version === (historyVersionRef.current[roomName] || 0)
          ? cached.messages
          : persisted;
      const canUseCache = Array.isArray(cachedMessages);
      const waiting = [...pendingMessagesRef.current.values()].filter(
        (message) => message.room === roomName,
      );
      const initial = canUseCache
        ? cachedMessages.filter(
            (message) =>
              !waiting.some(
                (item) => item.clientMessageId === message.clientMessageId,
              ),
          )
        : [];
      setMessages([...initial, ...waiting]);
      setLoadingMessages(!canUseCache);
      setHomeSearchOpen(false);
      setCurrentRoom(roomName);
      setShowProfile(false);
      setPrivateRoomPage("");

      // Opening a room clears its notifications and unread badge.
      setNotifications((previous) =>
        previous.filter((item) => item.room !== roomName),
      );
      setRooms((previous) =>
        previous.map((item) =>
          item.name === roomName ? { ...item, unreadCount: 0 } : item,
        ),
      );
      socket.emit("markRead", { room: roomName });
    },
    [user?.id],
  );

  enterRoomRef.current = enterRoom;

  useEffect(() => {
    if (!token) return undefined;
    let cleanup;
    let cancelled = false;
    startPushNotifications(token, (room) => enterRoomRef.current(room))
      .then((dispose) => {
        if (cancelled) dispose();
        else cleanup = dispose;
      })
      .catch((error) => console.error("Push setup failed:", error));
    return () => {
      cancelled = true;
      cleanup?.();
    };
  }, [token]);

  // Opening a conversation hides the home screen and its quick action dock.
  const joinRoom = (room) => {
    if (!room?.name) return;
    if (room.kicked) {
      notify.info("You were removed. Rejoin with the group ID and password.", {
        title: "Removed from group",
      });
      return;
    }
    setSearchMessageTarget(null);
    setViewProfileId(null);
    setAccountOpen(false);
    setSettingsSection("");
    if (homeSearchOpen) {
      setHomeSearchOpen(false);
      setChatSearchOpen(false);
      setChatSearch("");
      if (Capacitor.getPlatform() === "android")
        Keyboard.hide().catch(() => {});
    }

    if (room.name === currentRoom) {
      setShowProfile(false);
      setPrivateRoomPage("");
      return;
    }

    enterRoom(room.name);
  };

  // Header only: opens the private room details page.
  const openPrivateRoom = (room) => {
    if (!room?.name) return;
    if (room.name !== currentRoom) enterRoom(room.name);
    setShowProfile(false);
    setPrivateRoomPage(room.name);
  };

  const leaveRoom = () => {
    if (currentRoom) socket.emit("leaveRoom", currentRoom);
    setCurrentRoom("");
    setMessages([]);
    setPrivateRoomPage("");
  };

  // Android sends Back here for both the system button and the back gesture.
  // The order deliberately mirrors a navigation stack: overlay → detail → chat → home.
  const handleAndroidBack = useCallback(() => {
    if (window.__whisperCloseConfirmation) {
      window.__whisperCloseConfirmation();
    } else if (window.__whisperCloseMessageDelete) {
      window.__whisperCloseMessageDelete();
    } else if (window.__whisperCloseImagePreview) {
      window.__whisperCloseImagePreview();
    } else if (window.__whisperCloseAvatarPicker) {
      window.__whisperCloseAvatarPicker();
    } else if (window.__whisperCloseMessageSelection) {
      window.__whisperCloseMessageSelection();
    } else if (window.__whisperCloseRoomEditor) {
      window.__whisperCloseRoomEditor();
    } else if (roomConfirmation) {
      if (!confirmingRoomAction) setRoomConfirmation(null);
    } else if (selectedHomeChatNames.length) {
      setSelectedHomeChatNames([]);
    } else if (forwardingMessage) {
      if (!forwardBusy) setForwardingMessage(null);
    } else if (deleteHistoryTarget) {
      if (!deletingHistory) setDeleteHistoryTarget(null);
    } else if (clearHistoryTarget) {
      if (!deletingChatForMe) setClearHistoryTarget(null);
    } else if (notificationsOpen) {
      setNotificationsOpen(false);
    } else if (quickActionsOpen) {
      setQuickActionsOpen(false);
    } else if (showDirectMessage) {
      setShowDirectMessage(false);
    } else if (homeSearchOpen) {
      if (
        Capacitor.getPlatform() === "android" &&
        searchKeyboardVisible.current
      ) {
        searchKeyboardVisible.current = false;
        document.activeElement?.blur?.();
        Keyboard.hide().catch(() => {});
      } else setHomeSearchOpen(false);
    } else if (groupMember) {
      setGroupMember(null);
    } else if (viewProfileId) {
      setViewProfileId(null);
    } else if (showJoinPrivate) {
      setShowJoinPrivate(false);
    } else if (showCreate) {
      setShowCreate(false);
    } else if (showProfile) {
      setShowProfile(false);
    } else if (accountOpen) {
      if (settingsSection) setSettingsSection("");
      else setAccountOpen(false);
    } else if (privateRoomPage) {
      setPrivateRoomPage("");
    } else if (chatSearchOpen) {
      setChatSearchOpen(false);
      setChatSearch("");
    } else if (currentRoom) {
      socket.emit("leaveRoom", currentRoom);
      setCurrentRoom("");
      setMessages([]);
      setPrivateRoomPage("");
    }
    // On the chat home screen we intentionally do nothing: Back should not
    // close the Android app accidentally.
  }, [
    clearHistoryTarget,
    roomConfirmation,
    confirmingRoomAction,
    selectedHomeChatNames,
    forwardingMessage,
    forwardBusy,
    deleteHistoryTarget,
    deletingHistory,
    deletingChatForMe,
    quickActionsOpen,
    showDirectMessage,
    groupMember,
    viewProfileId,
    showJoinPrivate,
    showCreate,
    notificationsOpen,
    accountOpen,
    settingsSection,
    showProfile,
    privateRoomPage,
    homeSearchOpen,
    currentRoom,
    chatSearchOpen,
  ]);

  useEffect(() => {
    if (!quickActionsOpen) return undefined;
    const closeOnOutside = (event) => {
      if (!quickActionsRef.current?.contains(event.target))
        setQuickActionsOpen(false);
    };
    const closeOnEscape = (event) => {
      if (event.key === "Escape") setQuickActionsOpen(false);
    };
    document.addEventListener("pointerdown", closeOnOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [quickActionsOpen]);

  useEffect(() => {
    // Native Android calls this directly. Keeping the DOM event listener too
    // preserves compatibility with older builds of the native shell.
    window.__whisperHandleBack = handleAndroidBack;
    window.addEventListener("whisper:backbutton", handleAndroidBack);
    return () => {
      window.removeEventListener("whisper:backbutton", handleAndroidBack);
      if (window.__whisperHandleBack === handleAndroidBack) {
        delete window.__whisperHandleBack;
      }
    };
  }, [handleAndroidBack]);

  useEffect(() => {
    if (!homeSearchOpen || Capacitor.getPlatform() !== "android")
      return undefined;
    let active = true;
    let listeners = [];
    Promise.allSettled([
      Keyboard.addListener("keyboardDidShow", () => {
        searchKeyboardVisible.current = true;
      }),
      Keyboard.addListener("keyboardDidHide", () => {
        searchKeyboardVisible.current = false;
      }),
    ]).then((results) => {
      const registered = results
        .filter((result) => result.status === "fulfilled")
        .map((result) => result.value);
      if (active) listeners = registered;
      else registered.forEach((listener) => listener.remove());
    });
    return () => {
      active = false;
      listeners.forEach((listener) => listener.remove());
    };
  }, [homeSearchOpen]);

  const createPrivateRoom = (roomName, isPrivate, password, description) => {
    apiFetch("/api/rooms/createRoom", {
      method: "POST",
      token,
      body: { roomName, isPrivate, password, description },
    })
      .then(() => {
        setShowCreate(false);
        loadRooms();
      })
      .catch((error) =>
        notify.fail(error, "Couldn't create the group. Try again.", {
          title: error.status === 409 ? "Name already in use" : undefined,
        }),
      );
  };

  const joinPrivateRoomRequest = async (inviteId, password) => {
    const data = await apiFetch("/api/rooms/join-private", {
      method: "POST",
      token,
      body: { inviteId, password },
    });
    setShowJoinPrivate(false);
    loadRooms();
    enterRoom(data.room.name);
  };

  const startDirectMessage = (targetUsername, targetId) => {
    return apiFetch("/api/rooms/direct", {
      method: "POST",
      token,
      body: { username: targetUsername, ...(targetId && { targetId }) },
    })
      .then((data) => {
        setShowDirectMessage(false);
        loadRooms();
        if (data.status === "accepted") {
          setViewProfileId(null);
          setGroupMember(null);
          enterRoom(data.room.name);
        } else {
          loadRequests();
          setNotificationTab("requests");
          setNotificationsOpen(true);
          notify.info(
            data.status === "incoming"
              ? "This person has already sent you a request."
              : "Request sent. You can chat after they accept.",
          );
        }
      })
      .catch((error) =>
        notify.fail(error, "Couldn't start a direct message.", {
          title: error.status === 404 ? "User not found" : undefined,
        }),
      );
  };

  const respondToRequest = async (request, action) => {
    if (requestBusy) return;
    setRequestBusy(request.name);
    try {
      const data = await apiFetch(
        `/api/rooms/${encodeURIComponent(request.name)}/request/${action}`,
        { method: "POST", token },
      );
      await loadRequests();
      loadRooms();
      if (action === "accept") {
        setNotificationsOpen(false);
        setViewProfileId(null);
        setGroupMember(null);
        enterRoom(data.room);
      }
    } catch (error) {
      notify.fail(error, "Couldn't update the message request.");
      loadRequests();
    } finally {
      setRequestBusy("");
    }
  };

  const deleteRoom = async (room) => {
    if (deletingRoomRef.current) return;
    const approved = await confirm({
      title: "Delete group?",
      description: `Permanently delete “${chatTitle(room)}” and its messages and files for everyone?`,
      confirmLabel: "Delete group",
    });
    if (!approved || deletingRoomRef.current) return;
    deletingRoomRef.current = true;
    try {
      await apiFetch(`/api/rooms/${encodeURIComponent(room.name)}`, {
        method: "DELETE",
        token,
      });
      if (roomRef.current === room.name) leaveRoom();
      loadRooms();
    } catch (error) {
      notify.fail(error, "Couldn't delete that group.");
    } finally {
      deletingRoomRef.current = false;
    }
  };

  const requestClearHistory = (room) => {
    if (room?.name) setClearHistoryTarget(room);
  };

  const clearChatForMe = (room) => {
    if (!room?.name) return;
    setRoomConfirmationError("");
    setRoomConfirmation({ type: "clear", room });
  };

  const confirmRoomAction = async () => {
    if (!roomConfirmation || confirmingRoomAction) return;
    const { type, room } = roomConfirmation;
    setConfirmingRoomAction(true);
    setRoomConfirmationError("");
    try {
      if (type === "clear") {
        await apiFetch(
          `/api/rooms/${encodeURIComponent(room.name)}/clear-history`,
          { method: "POST", token, body: { keepVisible: true } },
        );
        historyCacheRef.current.delete(room.name);
        removeCachedHistory(user?.id, room.name);
        storageCacheRef.current.files = null;
        storageCacheRef.current.revision++;
        historyVersionRef.current[room.name] =
          (historyVersionRef.current[room.name] || 0) + 1;
        if (roomRef.current === room.name) {
          setMessages([]);
          refreshOpenHistory(room.name);
        }
        setRooms((previous) =>
          previous.map((item) =>
            item.name === room.name
              ? {
                  ...item,
                  historyCleared: false,
                  preview: null,
                  unreadCount: 0,
                }
              : item,
          ),
        );
        setRoomPreviews((previous) => {
          const next = { ...previous };
          delete next[room.name];
          return next;
        });
        loadRooms();
        setViewProfileId(null);
        setRoomConfirmation(null);
      } else {
        const fileIds = [
          ...new Set(
            messages
              .filter((message) => message.room === room.name)
              .map((message) => message.attachment?.id || message.voice?.id)
              .filter(Boolean),
          ),
        ];
        await apiFetch(`/api/rooms/${encodeURIComponent(room.name)}/leave`, {
          method: "POST",
          token,
        });
        historyCacheRef.current.delete(room.name);
        removeCachedHistory(user?.id, room.name);
        storageCacheRef.current.files = null;
        storageCacheRef.current.revision++;
        if (roomRef.current === room.name) leaveRoom();
        loadRooms();
        setRoomConfirmation(null);
        const removed = await Promise.allSettled(
          fileIds.map((id) => removeCachedAttachment(user?.id, id)),
        );
        if (removed.some((result) => result.status === "rejected"))
          notify.warning("You left, but some downloads couldn't be removed.");
      }
    } catch (error) {
      setRoomConfirmationError(
        error.message ||
          (type === "clear"
            ? "Couldn't clear this chat."
            : "Couldn't leave this group."),
      );
    } finally {
      setConfirmingRoomAction(false);
    }
  };

  const updateChatPreference = async (room, key, value) => {
    if (!room?.name) return;
    const preferenceId = JSON.stringify([room.name, key]);
    if (pendingChatPreferencesRef.current.has(preferenceId)) return;
    const previousValue = Boolean(room[key]);
    pendingChatPreferencesRef.current.set(preferenceId, { value });
    setPendingChatPreferences((previous) => ({
      ...previous,
      [preferenceId]: true,
    }));
    historyGenerationRef.current++;
    if (key === "muted") {
      if (value) mutedRoomsRef.current.add(room.name);
      else mutedRoomsRef.current.delete(room.name);
    }
    setRooms((previous) =>
      previous.map((item) =>
        item.name === room.name ? { ...item, [key]: value } : item,
      ),
    );
    try {
      await apiFetch(
        `/api/rooms/${encodeURIComponent(room.name)}/preferences`,
        { method: "PATCH", token, body: { [key]: value } },
      );
      if (key === "muted" && value)
        setNotifications((previous) =>
          previous.filter((item) => item.room !== room.name),
        );
    } catch (error) {
      historyGenerationRef.current++;
      if (key === "muted") {
        if (previousValue) mutedRoomsRef.current.add(room.name);
        else mutedRoomsRef.current.delete(room.name);
      }
      setRooms((previous) =>
        previous.map((item) =>
          item.name === room.name ? { ...item, [key]: previousValue } : item,
        ),
      );
      notify.fail(error, "Couldn't save this chat setting.");
    } finally {
      pendingChatPreferencesRef.current.delete(preferenceId);
      setPendingChatPreferences((previous) => {
        const next = { ...previous };
        delete next[preferenceId];
        return next;
      });
      loadRoomsRef.current();
    }
  };

  const deleteHistoryForEveryone = async () => {
    const room = deleteHistoryTarget;
    if (!room?.name || deletingHistory) return;
    const version = historyVersionRef.current[room.name] || 0;
    setDeletingHistory(true);
    try {
      await apiFetch(
        `/api/rooms/${encodeURIComponent(room.name)}/delete-history`,
        { method: "POST", token, timeout: 120000 },
      );
      if ((historyVersionRef.current[room.name] || 0) === version)
        applySharedHistoryDeleted(room.name);
      setDeleteHistoryTarget(null);
    } catch (error) {
      notify.fail(error, "Couldn't delete chat history.");
    } finally {
      setDeletingHistory(false);
    }
  };

  const clearHistory = () => {
    const room = clearHistoryTarget;
    if (!room?.name || deletingChatForMe) return;
    setDeletingChatForMe(true);

    apiFetch(`/api/rooms/${encodeURIComponent(room.name)}/delete-for-me`, {
      method: "POST",
      token,
    })
      .then(() => {
        historyCacheRef.current.delete(room.name);
        removeCachedHistory(user?.id, room.name);
        storageCacheRef.current.files = null;
        storageCacheRef.current.revision++;
        setRoomPreviews((previous) => {
          const next = { ...previous };
          delete next[room.name];
          return next;
        });
        setRooms((previous) =>
          previous.map((item) =>
            item.name === room.name
              ? {
                  ...item,
                  preview: null,
                  unreadCount: 0,
                  pinned: false,
                  historyCleared: true,
                }
              : item,
          ),
        );
        if (roomRef.current === room.name) leaveRoom();
        setClearHistoryTarget(null);
      })
      .catch((error) => notify.fail(error, "Couldn't delete this chat."))
      .finally(() => setDeletingChatForMe(false));
  };

  const beginHomeLongPress = (room, event) => {
    if (event.button !== 0) return;
    if (room.kicked) {
      homeLongPress.current.fired = false;
      return;
    }
    clearTimeout(homeLongPress.current.timer);
    homeLongPress.current.fired = false;
    homeLongPress.current.x = event.clientX;
    homeLongPress.current.y = event.clientY;
    homeLongPress.current.timer = setTimeout(() => {
      homeLongPress.current.fired = true;
      setSelectedHomeChatNames((previous) => previous.includes(room.name) ? previous : [...previous, room.name]);
    }, 550);
  };

  const endHomeLongPress = () => clearTimeout(homeLongPress.current.timer);
  const moveHomeLongPress = (event) => {
    if (
      Math.hypot(
        event.clientX - homeLongPress.current.x,
        event.clientY - homeLongPress.current.y,
      ) > 10
    )
      endHomeLongPress();
  };

  useEffect(() => () => clearTimeout(homeLongPress.current.timer), []);
  useEffect(() => {
    if (!selectedHomeChatNames.length) return undefined;
    const closeOnEscape = (event) => {
      if (event.key === "Escape") setSelectedHomeChatNames([]);
    };
    const closeOnOutsideClick = (event) => {
      if (!(event.target instanceof Element)) return;
      if (event.target.closest("[data-chat-selection-toolbar]")) return;
      if (event.target.closest("[data-chat-selection-row]")) return;
      setSelectedHomeChatNames([]);
    };
    window.addEventListener("keydown", closeOnEscape);
    document.addEventListener("click", closeOnOutsideClick, true);
    return () => {
      window.removeEventListener("keydown", closeOnEscape);
      document.removeEventListener("click", closeOnOutsideClick, true);
    };
  }, [selectedHomeChatNames.length]);
  useEffect(() => {
    setSelectedHomeChatNames((previous) => previous.filter((name) => rooms.some((room) => room.name === name && !room.kicked && !room.historyCleared)));
  }, [rooms]);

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

  const deleteMessage = (messageId) => {
    if (!requireConnection()) return;
    socket
      .timeout(15000)
      .emit("deleteMessage", { messageId }, (error, result) => {
        if (error || !result?.ok)
          notify.error(
            result?.error ||
              "Couldn't confirm deletion. Please check the chat and try again.",
          );
      });
  };

  const hideMessage = async (message) => {
    try {
      await apiFetch(`/api/messages/${encodeURIComponent(message._id)}/hide`, {
        method: "POST",
        token,
      });
      if (message.attachment?.id || message.voice?.id)
        await removeCachedAttachment(
          user?.id,
          message.attachment?.id || message.voice?.id,
        ).catch(() =>
          notify.error(
            "Message removed, but its download couldn't be removed.",
          ),
        );
      historyCacheRef.current.delete(message.room);
      removeCachedHistory(user?.id, message.room);
      historyVersionRef.current[message.room] =
        (historyVersionRef.current[message.room] || 0) + 1;
      setMessages((previous) =>
        previous.map((item) =>
          item._id === message._id
            ? deletedPlaceholder(item)
            : String(item.replyTo?.id) === String(message._id)
              ? {
                  ...item,
                  replyTo: {
                    ...item.replyTo,
                    user: "",
                    text: "Message deleted",
                  },
                }
              : item,
        ),
      );
      setRoomPreviews((previous) => {
        const next = { ...previous };
        delete next[message.room];
        return next;
      });
      loadRooms();
    } catch (error) {
      notify.fail(error, "Couldn't delete this message.");
    }
  };

  const forwardMessage = async (room) => {
    if (!forwardingMessage || forwardBusy) return;
    const sourceMessages = Array.isArray(forwardingMessage)
      ? forwardingMessage
      : [forwardingMessage];
    const destinations = Array.isArray(room) ? room : [room];
    if (!sourceMessages.length || !destinations.length) return;
    setForwardBusy(true);
    try {
      for (const destination of destinations) {
        for (const source of sourceMessages) {
          const key = `${source._id}:${destination.name}`;
          if (!forwardIdsRef.current.has(key))
            forwardIdsRef.current.set(
              key,
              globalThis.crypto?.randomUUID?.() ||
                `${Date.now()}-${Math.random().toString(36).slice(2)}`,
            );
          const data = await apiFetch(
            `/api/messages/${encodeURIComponent(source._id)}/forward`,
            {
              method: "POST",
              token,
              body: {
                room: destination.name,
                clientMessageId: forwardIdsRef.current.get(key),
              },
              timeout: 120000,
            },
          );
          const message = data.message;
          if (roomRef.current === destination.name)
            setMessages((previous) =>
              previous.some((item) => item._id === message._id)
                ? previous
                : [...previous, message],
            );
          setRoomPreviews((previous) => ({
            ...previous,
            [destination.name]: {
              text: message.text || "",
              voice: Boolean(message.voice?.id),
              attachment: message.attachment
                ? {
                    name: message.attachment.name,
                    image: message.attachment.mimeType?.startsWith("image/"),
                  }
                : null,
              sender: message.user,
              senderId: message.userId,
              timestamp: message.timestamp,
            },
          }));
        }
      }
      setForwardingMessage(null);
      loadRooms();
    } catch (error) {
      notify.fail(error, "Couldn't forward this message.");
    } finally {
      setForwardBusy(false);
    }
  };

  const reactToMessage = (messageId, emoji, action) =>
    requireConnection() &&
    socket.emit("reactMessage", { messageId, emoji, action });

  const transmitMessage = (message) => {
    historyCacheRef.current.delete(message.room);
    const id = message.clientMessageId;
    const pending = { ...message, pendingState: "sending" };
    pendingMessagesRef.current.set(id, pending);
    if (roomRef.current === message.room)
      setMessages((previous) =>
        previous.some((item) => item.clientMessageId === id)
          ? previous.map((item) =>
              item.clientMessageId === id ? pending : item,
            )
          : [...previous, pending],
      );
    socket.timeout(10000).emit(
      "sendMessage",
      {
        message: {
          text: message.text,
          room: message.room,
          replyToId: message.replyToId,
          clientMessageId: id,
        },
      },
      (error, result) => {
        if (result?.ok && result.message) {
          pendingMessagesRef.current.delete(id);
          setRoomPreviews((previous) => {
            const sent = result.message;
            if (
              previous[sent.room] &&
              new Date(previous[sent.room].timestamp) > new Date(sent.timestamp)
            )
              return previous;
            return {
              ...previous,
              [sent.room]: {
                text: sent.text || "",
                sender: sent.user,
                senderId: sent.userId,
                timestamp: sent.timestamp,
              },
            };
          });
          if (roomRef.current === message.room)
            setMessages((previous) => {
              if (previous.some((item) => item._id === result.message._id))
                return previous.filter(
                  (item) => !(item.pendingState && item.clientMessageId === id),
                );
              if (
                previous.some(
                  (item) => item.pendingState && item.clientMessageId === id,
                )
              )
                return previous.map((item) =>
                  item.pendingState && item.clientMessageId === id
                    ? result.message
                    : item,
                );
              return [...previous, result.message];
            });
        } else if (pendingMessagesRef.current.has(id)) {
          const failed = {
            ...pendingMessagesRef.current.get(id),
            pendingState: "failed",
          };
          pendingMessagesRef.current.set(id, failed);
          if (roomRef.current === message.room)
            setMessages((previous) =>
              previous.map((item) =>
                item.clientMessageId === id ? failed : item,
              ),
            );
          notify.error(
            result?.error || "Message not confirmed. Tap it to retry.",
            { title: "Message not sent" },
          );
        }
      },
    );
  };

  const sendImmediateMessage = (payload, reply) => {
    const message = {
      ...payload,
      _id: `pending-${payload.clientMessageId}`,
      user: username,
      userId: user.id,
      timestamp: new Date().toISOString(),
      readBy: [user.id],
      deliveredTo: [],
      ...(reply && {
        replyTo: {
          id: reply._id,
          user: reply.user,
          text:
            reply.text ||
            (reply.attachment?.id
              ? reply.attachment.mimeType?.startsWith("image/")
                ? "Photo"
                : reply.attachment.name || "File"
              : reply.voice?.id
                ? "Voice message"
                : "Message"),
        },
      }),
    };
    transmitMessage(message);
  };

  const toggleNotifications = () => {
    // Ask for system-notification permission on a user tap (never automatically).
    if (
      typeof Notification !== "undefined" &&
      Notification.permission === "default"
    ) {
      Notification.requestPermission().catch(() => {});
    }

    setNotificationsOpen((open) => {
      if (!open) {
        setNotificationTab("activity");
        loadRequests();
      }
      return !open;
    });
  };

  const activeRoom = rooms.find((room) => room.name === currentRoom);
  const activeRoomIsDirect = activeRoom
    ? isDirectRoom(activeRoom)
    : String(currentRoom).startsWith("dm-");
  const activeRoomName = activeRoom?.name;
  const activeMemberIds = !activeRoomIsDirect
    ? (activeRoom?.memberIds || []).map(String).join(",")
    : "";
  useEffect(() => {
    if (activeMemberIds) ensureProfiles(activeMemberIds.split(","));
  }, [activeMemberIds, ensureProfiles]);

  useEffect(() => {
    if (currentRoom && activeRoomName && !activeRoomIsDirect)
      getRoomDetails(currentRoom).catch(() => {});
  }, [currentRoom, activeRoomName, activeRoomIsDirect, getRoomDetails]);

  const activePeerOnline = activeRoom?.peerId
    ? presence[String(activeRoom.peerId)]
    : false;

  // "online", or "last seen …" when offline (nothing if we have never seen them leave)
  const peerLastSeen = activeRoom?.peerId
    ? lastSeen[String(activeRoom.peerId)] || activeRoom.peerLastSeen
    : null;
  const peerStatus = activePeerOnline ? "online" : formatLastSeen(peerLastSeen);
  const typingNames = [
    ...new Set(
      Object.values(typingUsers)
        .filter((entry) => String(entry.userId) !== String(user?.id))
        .map((entry) => entry.username),
    ),
  ];
  const typingStatus = typingNames.length
    ? activeRoomIsDirect
      ? "typing…"
      : typingNames.length === 1
        ? `${typingNames[0]} is typing…`
        : `${typingNames.slice(0, 2).join(", ")} are typing…`
    : "";

  const unreadNotifications = notifications.reduce(
    (sum, item) => sum + (item.count || 1),
    0,
  );
  const notificationBadgeCount =
    unreadNotifications +
    messageRequests.filter((request) => request.direction === "incoming")
      .length;

  const homeFilters = [
    { id: "all", label: "All" },
    { id: "unread", label: "Unread" },
    { id: "groups", label: "Groups" },
    ...homeFilterLists.map((list) => ({ id: `list:${list.id}`, label: list.name })),
    { id: "add", label: "" },
  ];

  const saveHomeFilter = (list) => {
    const next = [...homeFilterLists, list];
    setHomeFilterLists(next);
    writeCache(homeFilterStorageKey, next);
    setHomeFilter(`list:${list.id}`);
    setCreateHomeFilterOpen(false);
  };

  const openFilterActions = (filterId, target) => {
    const bar = filterBarRef.current;
    const trigger = target?.getBoundingClientRect?.();
    const bounds = bar?.getBoundingClientRect?.();
    if (trigger && bounds) {
      setFilterActionPosition({
        left: Math.max(0, Math.min(trigger.left - bounds.left, bounds.width - 220)),
        top: trigger.bottom - bounds.top + 6,
      });
    }
    setFilterActionId(filterId);
  };

  useEffect(() => {
    if (!filterActionId) return undefined;
    const closeOutside = (event) => {
      if (event.target.closest?.("[data-filter-actions]") || event.target.closest?.("[data-filter-trigger]")) return;
      setFilterActionId("");
    };
    const closeEscape = (event) => {
      if (event.key === "Escape") setFilterActionId("");
    };
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("keydown", closeEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("keydown", closeEscape);
    };
  }, [filterActionId]);

  const startFilterLongPress = (filterId, target) => {
    window.clearTimeout(filterLongPressTimerRef.current);
    filterLongPressedRef.current = false;
    filterLongPressTimerRef.current = window.setTimeout(() => {
      filterLongPressedRef.current = true;
      openFilterActions(filterId, target);
    }, 480);
  };

  const cancelFilterLongPress = () => {
    window.clearTimeout(filterLongPressTimerRef.current);
  };

  const homeRooms = useMemo(
    () =>
      rooms
        .filter((room) => {
          if (room.historyCleared) return false;
          if (homeFilter === "all") return true;
          if (homeFilter === "unread") return (room.unreadCount || 0) > 0;
          if (homeFilter === "groups") return !isDirectRoom(room);
          const listId = homeFilter.startsWith("list:") ? homeFilter.slice(5) : "";
          const list = homeFilterLists.find((item) => String(item.id) === listId);
          if (!list) return true;
          return isDirectRoom(room)
            ? (list.peopleIds || []).map(String).includes(String(room.peerId))
            : (list.groupNames || []).includes(room.name);
        })
        .sort((a, b) => {
          if (Boolean(a.pinned) !== Boolean(b.pinned))
            return Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
          const aAt = new Date(roomPreviews[a.name]?.timestamp || 0).getTime();
          const bAt = new Date(roomPreviews[b.name]?.timestamp || 0).getTime();
          return bAt - aAt || (b.unreadCount || 0) - (a.unreadCount || 0);
        }),
    [rooms, roomPreviews, homeFilter, homeFilterLists],
  );

  const filterActionList = homeFilterLists.find((list) => `list:${list.id}` === filterActionId);
  const filterActionRooms = rooms.filter((room) => {
    if (room.historyCleared) return false;
    if (filterActionId === "all") return true;
    if (filterActionId === "unread") return (room.unreadCount || 0) > 0;
    if (filterActionId === "groups") return !isDirectRoom(room);
    if (!filterActionList) return false;
    return isDirectRoom(room)
      ? (filterActionList.peopleIds || []).map(String).includes(String(room.peerId))
      : (filterActionList.groupNames || []).includes(room.name);
  });
  const filterActionIsMuted = filterActionRooms.length > 0 && filterActionRooms.every((room) => room.muted);

  const muteFilterRooms = async () => {
    if (!filterActionRooms.length || filterActionBusy) return;
    setFilterActionBusy(true);
    try {
      await Promise.all(filterActionRooms.map((room) => updateChatPreference(room, "muted", !filterActionIsMuted)));
    } finally {
      setFilterActionBusy(false);
      setFilterActionId("");
    }
  };

  const deleteHomeFilter = async () => {
    if (!filterActionList) return;
    const approved = await confirm({
      title: "Delete filter?",
      description: `Remove “${filterActionList.name}” from your filters? Your chats and groups will stay unchanged.`,
      confirmLabel: "Delete filter",
    });
    if (!approved) return;
    const next = homeFilterLists.filter((list) => list.id !== filterActionList.id);
    setHomeFilterLists(next);
    writeCache(homeFilterStorageKey, next);
    if (homeFilter === filterActionId) setHomeFilter("all");
    setFilterActionId("");
  };

  const clearNotifications = () => {
    setNotifications([]);
    setNotificationsOpen(false);
  };

  const allProfiles = {
    ...profiles,
    [String(user?.id)]: user,
  };
  const selectedHomeChats = selectedHomeChatNames
    .map((name) => rooms.find((room) => room.name === name))
    .filter(Boolean);
  const selectedChatsPinned = selectedHomeChats.length > 0 && selectedHomeChats.every((room) => room.pinned);
  const selectedChatsMuted = selectedHomeChats.length > 0 && selectedHomeChats.every((room) => room.muted);
  const selectedChatsPinPending = selectedHomeChats.some((room) => pendingChatPreferences[JSON.stringify([room.name, "pinned"])]);
  const selectedChatsMutePending = selectedHomeChats.some((room) => pendingChatPreferences[JSON.stringify([room.name, "muted"])]);
  const chatSelectionActions = {
    count: selectedHomeChats.length,
    allPinned: selectedChatsPinned,
    allMuted: selectedChatsMuted,
    pinPending: selectedChatsPinPending,
    mutePending: selectedChatsMutePending,
    onClose: () => setSelectedHomeChatNames([]),
    onPin: () => Promise.all(selectedHomeChats.map((room) => updateChatPreference(room, "pinned", !selectedChatsPinned))),
    onMute: () => Promise.all(selectedHomeChats.map((room) => updateChatPreference(room, "muted", !selectedChatsMuted))),
    onDelete: async () => {
      if (selectedHomeChats.length === 1) {
        const [room] = selectedHomeChats;
        setSelectedHomeChatNames([]);
        requestClearHistory(room);
        return;
      }
      const approved = await confirm({
        title: `Delete ${selectedHomeChats.length} chats?`,
        description: "These conversations will be removed from your list. Other people keep their messages.",
        confirmLabel: "Delete chats",
      });
      if (!approved) return;
      const results = await Promise.allSettled(selectedHomeChats.map((room) => apiFetch(`/api/rooms/${encodeURIComponent(room.name)}/delete-for-me`, { method: "POST", token })));
      const deletedNames = new Set(results.flatMap((result, index) => result.status === "fulfilled" ? [selectedHomeChats[index].name] : []));
      for (const roomName of deletedNames) {
        historyCacheRef.current.delete(roomName);
        removeCachedHistory(user?.id, roomName);
      }
      storageCacheRef.current.files = null;
      storageCacheRef.current.revision++;
      setRoomPreviews((previous) => Object.fromEntries(Object.entries(previous).filter(([name]) => !deletedNames.has(name))));
      setRooms((previous) => previous.map((room) => deletedNames.has(room.name) ? { ...room, preview: null, unreadCount: 0, pinned: false, historyCleared: true } : room));
      if (results.some((result) => result.status === "rejected")) notify.warning(`${deletedNames.size} of ${selectedHomeChats.length} chats deleted. Some couldn't be removed.`);
      else notify.success(`${deletedNames.size} chats deleted.`);
      setSelectedHomeChatNames([]);
    },
  };

  return (
    <div className="h-app flex min-h-0 overflow-hidden bg-fog-50 text-ink-900 dark:bg-coal dark:text-neutral-100">
      <section className="flex min-h-0 min-w-0 w-full flex-1 flex-col overflow-hidden">
        {/* STICKY NAVIGATION HEADER */}
        <header
          className={`safe-t sticky top-0 ${messageSelection ? "z-[60]" : "z-30"} ${homeSearchOpen ? "hidden" : "flex"} min-h-[calc(60px+var(--safe-top))] shrink-0 items-center justify-between gap-2 page-gutter sm:gap-3 ${!currentRoom && !viewProfileId && !showProfile && !accountOpen && !privateRoomPage ? "border-b border-transparent bg-transparent backdrop-blur-none dark:border-transparent dark:bg-transparent" : "border-b border-fog-200 bg-white/95 backdrop-blur-xl dark:border-white/10 dark:bg-coal-header"}`}
        >
          {selectedHomeChatNames.length > 0 ? (
            <ChatSelectionBar {...chatSelectionActions} />
          ) : messageSelection ? (
            <>
              <button
                type="button"
                aria-label="Close message selection"
                title="Back"
                onClick={() => messageActionsRef.current?.("close")}
                className="-ml-2 grid h-10 w-10 shrink-0 place-items-center rounded-xl text-ink-700 hover:bg-fog-100 dark:text-neutral-200 dark:hover:bg-white/10"
              >
                <FiArrowLeft size={22} />
              </button>
              <span
                className="min-w-0 flex-1 text-sm font-semibold"
                aria-label={`${messageSelection.count || 1} messages selected`}
              >
                {messageSelection.count || 1}
              </span>
              <div className="flex shrink-0 items-center gap-0.5 max-[359px]:gap-0 max-[359px]:[&>button]:w-9 max-[320px]:[&>button]:w-8 sm:gap-1">
                {messageSelection.canReply && (
                  <button
                    type="button"
                    aria-label="Reply"
                    title="Reply"
                    onClick={() => messageActionsRef.current?.("reply")}
                    className="grid h-10 w-10 place-items-center rounded-xl hover:bg-fog-100 dark:hover:bg-white/10"
                  >
                    <FiCornerUpLeft size={20} />
                  </button>
                )}
                {messageSelection.canEdit && (
                  <button
                    type="button"
                    aria-label="Edit message"
                    title="Edit"
                    onClick={() => messageActionsRef.current?.("edit")}
                    className="grid h-10 w-10 place-items-center rounded-xl hover:bg-fog-100 dark:hover:bg-white/10"
                  >
                    <FiEdit2 size={19} />
                  </button>
                )}
                <button
                  type="button"
                  aria-label="Delete message"
                  title="Delete"
                  onClick={() => messageActionsRef.current?.("delete")}
                  className="grid h-10 w-10 place-items-center rounded-xl hover:bg-fog-100 dark:hover:bg-white/10"
                >
                  <FiTrash2 size={20} />
                </button>
                <button
                  type="button"
                  aria-label="Copy message"
                  title="Copy"
                  onClick={() => messageActionsRef.current?.("copy")}
                  className="grid h-10 w-10 place-items-center rounded-xl hover:bg-fog-100 dark:hover:bg-white/10"
                >
                  <FiCopy size={19} />
                </button>
                {messageSelection.hasCaption && (
                  <button
                    type="button"
                    aria-label="Copy caption"
                    title="Copy caption"
                    onClick={() => messageActionsRef.current?.("copyCaption")}
                    className="grid h-10 w-10 place-items-center rounded-xl hover:bg-fog-100 dark:hover:bg-white/10"
                  >
                    <FiType size={19} />
                  </button>
                )}
                <button
                  type="button"
                  aria-label="Forward message"
                  title="Forward"
                  onClick={() => messageActionsRef.current?.("forward")}
                  className="grid h-10 w-10 place-items-center rounded-xl hover:bg-fog-100 dark:hover:bg-white/10"
                >
                  <GoShareAndroid size={20} />
                </button>
              </div>
            </>
          ) : (
            <>
              {viewProfileId ||
              showProfile ||
              accountOpen ||
              privateRoomPage ? (
                <button
                  type="button"
                  onClick={() => {
                    if (viewProfileId) setViewProfileId(null);
                    else if (showProfile) setShowProfile(false);
                    else if (accountOpen && settingsSection)
                      setSettingsSection("");
                    else if (accountOpen) setAccountOpen(false);
                    else setPrivateRoomPage("");
                  }}
                  aria-label="Back"
                  className="-ml-2 grid h-10 w-10 shrink-0 place-items-center rounded-xl text-ink-600 transition hover:bg-fog-100 hover:text-iris-600 active:scale-95 dark:text-neutral-200 dark:hover:bg-white/10 dark:hover:text-iris-300"
                >
                  <FiArrowLeft size={22} />
                </button>
              ) : currentRoom ? (
                <button
                  type="button"
                  onClick={leaveRoom}
                  aria-label="Back to chats"
                  title="Back to chats"
                  className="-ml-2 grid h-10 w-10 shrink-0 place-items-center rounded-xl text-ink-600 transition hover:bg-fog-100 dark:text-neutral-200 dark:hover:bg-white/10"
                >
                  <FiArrowLeft size={22} />
                </button>
              ) : (
                <div className="flex shrink-0 items-center gap-2">
                  <h1 className="font-display text-[1.75rem] font-extrabold tracking-tight text-ink-900 dark:text-white sm:text-[1.875rem]">
                    Whisper
                  </h1>
                </div>
              )}

              {/* Room information */}
              <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-2.5">
                {viewProfileId ? (
                  <h1 className="truncate text-base font-bold tracking-tight">
                    Profile
                  </h1>
                ) : showProfile ? (
                  <h1 className="truncate text-base font-bold tracking-tight text-ink-900 dark:text-white">
                    Profile
                  </h1>
                ) : accountOpen ? (
                  settingsSection ? (
                    <h1 className="truncate text-base font-bold">
                      {{
                        account: "Account",
                        devices: "Devices",
                        notifications: "Notifications",
                        privacy: "Privacy",
                        storage: "Storage",
                        appearance: "Appearance",
                        help: "Help center",
                        info: "App info",
                      }[settingsSection] || ""}
                    </h1>
                  ) : null
                ) : privateRoomPage ? (
                  <>
                    <RoomIcon icon={activeRoom?.icon} size={36} />
                    <h1 className="truncate text-base font-bold tracking-tight text-ink-900 dark:text-white">
                      {chatTitle(activeRoom)}
                    </h1>
                  </>
                ) : currentRoom ? (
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
                          name={
                            activeRoom.peerUsername || activeRoom.displayName
                          }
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
                          {allProfiles[String(activeRoom.peerId)]
                            ?.displayName || chatTitle(activeRoom)}
                        </span>

                        {(typingStatus || peerStatus) && (
                          <span
                            className={`ml-0.5 block truncate text-xs leading-none ${typingStatus || activePeerOnline ? "font-medium text-iris-600 dark:text-iris-300" : "text-ink-800 dark:text-neutral-400"}`}
                          >
                            {typingStatus || peerStatus}
                          </span>
                        )}
                      </span>
                    </button>
                  ) : activeRoom && !activeRoomIsDirect ? (
                    /* Room header opens its member and moderation page. */
                    <button
                      type="button"
                      onClick={() => openPrivateRoom(activeRoom)}
                      title="View group details"
                      className="flex min-w-0 items-center gap-2.5 rounded-xl text-left transition"
                    >
                      <RoomIcon icon={activeRoom?.icon} size={36} />

                      <span className="min-w-0">
                        <span className="block truncate text-sm font-bold tracking-tight text-ink-900 dark:text-white sm:text-base">
                          {chatTitle(activeRoom)}
                        </span>
                        {typingStatus && (
                          <span className="block truncate text-xs text-iris-600 dark:text-iris-300">
                            {typingStatus}
                          </span>
                        )}
                      </span>
                    </button>
                  ) : (
                    <>
                      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-iris-500/10 text-iris-600 dark:bg-iris-500/15 dark:text-iris-300">
                        <FiMessageCircle size={18} />
                      </span>

                      <div className="min-w-0">
                        <h1 className="truncate text-sm font-bold tracking-tight text-ink-900 dark:text-white sm:text-base">
                          {chatTitle(activeRoom)}
                        </h1>
                      </div>
                    </>
                  )
                ) : null}
              </div>

              {/* Chat search */}
              {currentRoom &&
                !viewProfileId &&
                !showProfile &&
                !accountOpen &&
                !privateRoomPage && (
                  <button
                    type="button"
                    onClick={() => {
                      setChatSearchOpen((open) => !open);
                      setChatSearch("");
                    }}
                    aria-label={
                      chatSearchOpen ? "Close chat search" : "Search this chat"
                    }
                    aria-expanded={chatSearchOpen}
                    title="Search this chat"
                    className="grid h-10 w-10 shrink-0 place-items-center rounded-xl text-ink-600 transition hover:bg-fog-100 dark:text-neutral-200 dark:hover:bg-white/10"
                  >
                    <FiSearch size={19} />
                  </button>
                )}

              {/* Header actions */}
              <div
                className={`shrink-0 items-center gap-1 sm:gap-2 ${
                  viewProfileId ||
                  (currentRoom &&
                    !showProfile &&
                    !accountOpen &&
                    !privateRoomPage)
                    ? "hidden"
                    : "flex"
                }`}
              >
                {/* Notifications */}
                <div ref={notificationsRef} className="relative shrink-0">
                  <button
                    type="button"
                    onClick={toggleNotifications}
                    aria-label="Notifications"
                    aria-expanded={notificationsOpen}
                    className="relative grid h-11 w-11 place-items-center rounded-xl text-ink-600 transition hover:bg-fog-100 dark:text-neutral-200 dark:hover:bg-white/10"
                  >
                    <FiBell size={21} />

                    {notificationBadgeCount > 0 && (
                      <span className="absolute right-1 top-1 grid h-4 min-w-4 place-items-center rounded-full bg-iris-600 px-1 text-[0.5625rem] font-bold text-ink-950">
                        {Math.min(notificationBadgeCount, 99)}
                      </span>
                    )}
                  </button>

                  {notificationsOpen && (
                    <NotificationsPopover
                      tab={notificationTab}
                      setTab={setNotificationTab}
                      activity={notifications}
                      rooms={rooms}
                      requests={messageRequests}
                      loading={requestsLoading}
                      error={requestsError}
                      busy={requestBusy}
                      onRefresh={loadRequests}
                      onAction={respondToRequest}
                      onOpenRoom={(roomName) => {
                        enterRoom(roomName);
                        setNotificationsOpen(false);
                      }}
                      onClear={clearNotifications}
                    />
                  )}
                </div>

                {/* Account menu */}
                <div className="relative shrink-0" ref={accountRef}>
                  <button
                    type="button"
                    onClick={() => {
                      setHomeSearchOpen(false);
                      setAccountOpen((open) => !open);
                      setShowProfile(false);
                      setSettingsSection("");
                    }}
                    aria-expanded={accountOpen}
                    aria-label="Account menu"
                    className="flex h-10 items-center gap-1.5 rounded-xl px-1.5 transition hover:bg-fog-100 dark:hover:bg-white/10 sm:px-2"
                  >
                    <Avatar name={username} avatar={user?.avatar} size={36} />

                    <span className="hidden max-w-28 truncate text-sm font-semibold sm:block">
                      {displayName}
                    </span>
                  </button>
                </div>
              </div>
            </>
          )}
        </header>

        {/* Main content: only this area changes/scrolls */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          {!homeSearchOpen &&
            currentRoom &&
            chatSearchOpen &&
            !viewProfileId &&
            !showProfile &&
            !accountOpen &&
            !privateRoomPage && (
              <div className="flex shrink-0 items-center gap-2 border-b border-fog-200 bg-white page-gutter py-2 dark:border-white/10 dark:bg-coal-raised">
                <FiSearch
                  size={17}
                  className="text-ink-500 dark:text-neutral-300"
                />
                <input
                  autoFocus
                  value={chatSearch}
                  onChange={(event) => setChatSearch(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") {
                      setChatSearchOpen(false);
                      setChatSearch("");
                    }
                  }}
                  placeholder="Search this chat"
                  aria-label="Search this chat"
                  className="min-w-0 flex-1 bg-transparent py-2 text-base text-ink-900 outline-none dark:text-white"
                />
                <button
                  type="button"
                  onClick={() => {
                    setChatSearchOpen(false);
                    setChatSearch("");
                  }}
                  aria-label="Close chat search"
                  className="rounded-lg p-2 text-ink-600 hover:bg-fog-100 dark:text-neutral-300 dark:hover:bg-white/10"
                >
                  <FiX size={18} />
                </button>
              </div>
            )}
          {!currentRoom &&
            !viewProfileId &&
            !showProfile &&
            !accountOpen &&
            !privateRoomPage &&
            !homeSearchOpen && (
              <div className="shrink-0 bg-fog-50 page-gutter pt-1 pb-2 dark:bg-coal">
                <button
                  type="button"
                  onClick={() => {
                    setHomeSearchOpen(true);
                    searchKeyboardVisible.current =
                      Capacitor.getPlatform() === "android";
                  }}
                  aria-label="Search messages and people"
                  className="mx-auto flex min-h-12 w-full max-w-[800px] items-center gap-3 rounded-full border border-fog-200 bg-white px-4 text-left text-sm text-ink-500 shadow-sm transition hover:border-iris-300 dark:border-white/10 dark:bg-coal-raised dark:text-neutral-400 sm:text-base"
                >
                  <FiSearch size={18} className="shrink-0" />
                  <span>Search messages and people</span>
                </button>
              </div>
            )}
          {!currentRoom &&
          !viewProfileId &&
          !showProfile &&
          !accountOpen &&
          !privateRoomPage &&
          homeSearchOpen ? (
            <HomeSearchPage
              token={token}
              rooms={rooms}
              viewer={user}
              onClose={() => {
                setHomeSearchOpen(false);
                if (Capacitor.getPlatform() === "android")
                  Keyboard.hide().catch(() => {});
              }}
              onChat={joinRoom}
              onPerson={(person) => {
                setHomeSearchOpen(false);
                setViewProfileId(null);
                setAccountOpen(false);
                setPrivateRoomPage("");
                setChatSearchOpen(false);
                setChatSearch("");
                if (Capacitor.getPlatform() === "android")
                  Keyboard.hide().catch(() => {});
                const existing = rooms.find(
                  (room) =>
                    room.isDirect &&
                    !room.kicked &&
                    String(room.peerId) === String(person.id) &&
                    !room.historyCleared,
                );
                if (existing) joinRoom(existing);
                else {
                  setDirectUsername(person.username);
                  setDirectLookup(null);
                  setShowDirectMessage(true);
                }
              }}
              onMessage={(message, room) => {
                if (room?.kicked) {
                  joinRoom(room);
                  return;
                }
                joinRoom(room || { name: message.room });
                setSearchMessageTarget({
                  room: message.room,
                  id: String(message._id),
                });
              }}
            />
          ) : viewProfileId ? (
            <ContactPage
              key={viewProfileId}
              userId={viewProfileId}
              token={token}
              viewer={user}
              cached={allProfiles[String(viewProfileId)]}
              initialMessages={
                currentRoom &&
                !loadingMessages &&
                !historyLoadError &&
                rooms.some(
                  (room) =>
                    room.name === currentRoom &&
                    room.isDirect &&
                    String(room.peerId) === String(viewProfileId),
                )
                  ? messages
                  : null
              }
              room={rooms.find(
                (room) =>
                  isDirectRoom(room) &&
                  String(room.peerId) === String(viewProfileId),
              )}
              rooms={rooms}
              onViewerChange={onProfileChange}
              onMute={(room) =>
                updateChatPreference(room, "muted", !room.muted)
              }
              onClearChat={clearChatForMe}
              onOpenGroup={joinRoom}
              onForward={(message) => {
                forwardIdsRef.current = new Map();
                setForwardingMessage(message);
              }}
              onBack={() => setViewProfileId(null)}
            />
          ) : showProfile ? (
            <ProfilePage
              user={user}
              token={token}
              onSave={onProfileChange}
              onBack={() => setShowProfile(false)}
            />
          ) : accountOpen ? (
            <SettingsPage
              user={user}
              token={token}
              rooms={rooms}
              storageCacheRef={storageCacheRef}
              onSave={onProfileChange}
              onProfile={() => setShowProfile(true)}
              onLogout={onLogout}
              toggleTheme={toggleTheme}
              themeMode={themeMode}
              setThemeMode={setThemeMode}
              fontSizeMode={fontSizeMode}
              setFontSizeMode={setFontSizeMode}
              onCheckUpdate={onCheckUpdate}
              section={settingsSection}
              setSection={setSettingsSection}
            />
          ) : privateRoomPage ? (
            <PrivateRoomPage
              key={privateRoomPage}
              roomName={privateRoomPage}
              initialRoom={roomDetailsCacheRef.current.get(privateRoomPage)}
              token={token}
              viewerId={user?.id}
              chatRoom={rooms.find((room) => room.name === privateRoomPage)}
              messages={messages}
              loadingMessages={loadingMessages}
              onDeleteRoom={deleteRoom}
              onLeaveRoom={(isOwner) => {
                setRoomConfirmationError("");
                setRoomConfirmation({
                  type: "leave",
                  room: rooms.find((item) => item.name === privateRoomPage) || {
                    name: privateRoomPage,
                  },
                  isOwner,
                });
              }}
              onOpenProfile={(id, profile, roomDetails) =>
                setGroupMember({
                  id,
                  room: privateRoomPage,
                  profile: { ...allProfiles[String(id)], ...profile },
                  roomDetails,
                })
              }
              onChanged={loadRooms}
              onMute={(room) =>
                updateChatPreference(room, "muted", !room.muted)
              }
              onClearChat={clearChatForMe}
              onForward={(message) => {
                forwardIdsRef.current = new Map();
                setForwardingMessage(message);
              }}
              onHideMessage={hideMessage}
            />
          ) : currentRoom ? (
            <>
              <Messages
                onSelectionChange={setMessageSelection}
                selectionActionsRef={messageActionsRef}
                onCopy={clipboard.copy}
                messages={messages}
                targetMessageId={
                  searchMessageTarget?.room === currentRoom
                    ? searchMessageTarget.id
                    : null
                }
                onTargetReached={() => setSearchMessageTarget(null)}
                search={chatSearch}
                user={username}
                userId={user?.id}
                currentRoom={currentRoom}
                loading={loadingMessages}
                loadError={historyLoadError}
                onRetryLoad={() => retryHistoryRef.current()}
                onStartEdit={setEditingMessage}
                onDeleteMessage={deleteMessage}
                onReply={(message) => {
                  setReplyingTo(message);
                  const input = composerInputRef.current;
                  if (!input) return;
                  if (
                    Capacitor.getPlatform() === "android" &&
                    document.activeElement === input
                  )
                    input.blur();
                  input.focus({ preventScroll: true });
                  if (Capacitor.getPlatform() === "android")
                    Keyboard.show().catch(() => {});
                }}
                onReact={reactToMessage}
                onRetryMessage={transmitMessage}
                onForwardMessage={(message) => {
                  forwardIdsRef.current = new Map();
                  setForwardingMessage(message);
                }}
                onHideMessage={hideMessage}
                isDirect={activeRoomIsDirect}
                profiles={allProfiles}
                mentionMembers={
                  activeRoomIsDirect
                    ? []
                    : (activeRoom?.memberIds || [])
                        .map((id) => allProfiles[String(id)])
                        .filter((member) => member?.username)
                }
                onEnsureProfiles={ensureProfiles}
                onOpenProfile={async (id, profile) => {
                  if (activeRoomIsDirect) {
                    setViewProfileId(id);
                    return;
                  }
                  const roomName = currentRoom;
                  const sequence = ++memberOpenSequenceRef.current;
                  const memberId = String(id);
                  try {
                    const roomDetails =
                      roomDetailsCacheRef.current.get(roomName) ||
                      (!(roomDetailsVersionsRef.current.get(roomName) || 0) &&
                      Array.isArray(activeRoom?.memberIds) &&
                      Array.isArray(activeRoom?.adminIds)
                        ? {
                            ownerId: activeRoom.ownerId,
                            isAdmin: activeRoom.isAdmin,
                            members: activeRoom.memberIds.includes(memberId)
                              ? [
                                  {
                                    id: memberId,
                                    isAdmin:
                                      activeRoom.adminIds.includes(memberId),
                                  },
                                ]
                              : [],
                          }
                        : await getRoomDetails(roomName));
                    if (
                      sequence !== memberOpenSequenceRef.current ||
                      roomRef.current !== roomName ||
                      privateRoomPageRef.current ||
                      showProfileRef.current
                    )
                      return;
                    const member = roomDetails.members?.find(
                      (item) => String(item.id) === memberId,
                    );
                    setGroupMember({
                      id,
                      room: roomName,
                      profile: { ...member, ...profile },
                      roomDetails,
                    });
                  } catch (error) {
                    if (
                      sequence === memberOpenSequenceRef.current &&
                      roomRef.current === roomName
                    )
                      notify.fail(
                        error,
                        "Couldn't open this member. Try again.",
                      );
                  }
                }}
                token={token}
              />

              {activeRoom?.blockedByYou ||
              activeRoom?.blockedByPeer ||
              activeRoom?.canSend === false ? (
                <div
                  role="status"
                  className="border-t border-fog-200 bg-white page-content text-center text-sm text-ink-500 dark:border-white/10 dark:bg-coal-raised dark:text-neutral-400"
                >
                  {activeRoom?.blockedByYou
                    ? "You blocked this user. Unblock them to send messages."
                    : activeRoom?.blockedByPeer
                      ? "This user blocked you. You can't send messages."
                      : "You cannot send messages in this group."}
                </div>
              ) : (
                <InputBox
                  key={currentRoom}
                  currentRoom={currentRoom}
                  token={token}
                  inputRef={composerInputRef}
                  mentionMembers={
                    activeRoomIsDirect
                      ? []
                      : (activeRoom?.memberIds || [])
                          .map((id) => allProfiles[String(id)])
                          .filter(
                            (member) =>
                              member?.username &&
                              String(member.id || member._id) !==
                                String(user?.id),
                          )
                  }
                  clipboard={clipboard}
                  onLeave={leaveRoom}
                  editing={editingMessage}
                  onCancelEdit={() => setEditingMessage(null)}
                  onSubmitEdit={editMessage}
                  onSendMessage={sendImmediateMessage}
                  onFileConfirmed={(message) => {
                    if (!message) return;
                    if (message.room === roomRef.current)
                      setMessages((previous) =>
                        previous.some((item) => item._id === message._id)
                          ? previous
                          : [...previous, message],
                      );
                    setRoomPreviews((previous) => ({
                      ...previous,
                      [message.room]: {
                        text: message.text || "",
                        attachment: {
                          name: message.attachment?.name,
                          image:
                            message.attachment?.mimeType?.startsWith("image/"),
                        },
                        sender: message.user,
                        senderId: message.userId,
                        timestamp: message.timestamp,
                      },
                    }));
                  }}
                  replying={replyingTo}
                  onCancelReply={() => setReplyingTo(null)}
                />
              )}
            </>
          ) : (
            <div className="relative flex min-h-0 flex-1">
              <main className="min-h-0 min-w-0 flex-1 overflow-y-auto bg-fog-50 page-content pb-[calc(var(--safe-bottom)+6.5rem)] dark:bg-coal">
                <div className="mx-auto max-w-[800px]">
                  <div
                    ref={filterBarRef}
                    className="relative mb-5 flex flex-wrap items-center gap-2"
                    role="tablist"
                    aria-label="Chat filters"
                  >
                    {homeFilters.map(({ id, label }) => {
                      if (id === "add") {
                        return (
                          <button
                            key="add-filter"
                            type="button"
                            onClick={() => { tapHaptic(); setCreateHomeFilterOpen(true); }}
                            aria-label="Create filter list"
                            title="Create filter list"
                            className="inline-flex min-h-9 min-w-9 flex-none items-center justify-center rounded-full border border-fog-200 bg-white text-ink-600 transition hover:bg-fog-100 dark:border-white/10 dark:bg-coal-raised dark:text-neutral-300 dark:hover:bg-white/10"
                          >
                            <FiPlus size={17} />
                          </button>
                        );
                      }
                      const unread =
                        id === "unread"
                          ? rooms.reduce(
                              (sum, room) => sum + (room.unreadCount || 0),
                              0,
                            )
                          : 0;
                      const selected = homeFilter === id;
                      return (
                        <button
                          key={id}
                          type="button"
                          data-filter-trigger="true"
                          role="tab"
                          aria-selected={selected}
                          onPointerDown={(event) => {
                            if (event.pointerType !== "mouse" || event.button === 0) startFilterLongPress(id, event.currentTarget);
                          }}
                          onPointerUp={cancelFilterLongPress}
                          onPointerCancel={cancelFilterLongPress}
                          onPointerLeave={cancelFilterLongPress}
                          onContextMenu={(event) => {
                            event.preventDefault();
                            cancelFilterLongPress();
                            filterLongPressedRef.current = true;
                            openFilterActions(id, event.currentTarget);
                          }}
                          onClick={() => {
                            if (filterLongPressedRef.current) {
                              filterLongPressedRef.current = false;
                              return;
                            }
                            tapHaptic();
                            setFilterActionId("");
                            setHomeFilter(id);
                          }}
                          className={`relative inline-flex min-h-9 max-w-[160px] flex-none items-center justify-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition-all sm:px-4 sm:text-[0.8125rem] ${
                            selected
                              ? "border-iris-500 bg-iris-500/10 text-iris-700 dark:text-iris-300"
                              : "border-fog-200 bg-white text-ink-600 hover:border-iris-300 dark:border-white/10 dark:bg-coal-raised dark:text-neutral-300"
                          }`}
                        >
                          <span className="truncate">{label}</span>
                          {unread > 0 && (
                            <span className="grid h-4 min-w-4 place-items-center rounded-full bg-iris-600 px-1 text-[0.625rem] font-bold text-ink-950">
                              {unread > 99 ? "99+" : unread}
                            </span>
                          )}
                        </button>
                      );
                    })}
                    {filterActionId && (
                      <div
                        data-filter-actions="true"
                        role="menu"
                        aria-label={`${filterActionList?.name || ({ all: "All", unread: "Unread", groups: "Groups" }[filterActionId] || "Filter")} actions`}
                        style={{ left: filterActionPosition.left, top: filterActionPosition.top }}
                        className="absolute z-40 w-max min-w-[88px] max-w-[calc(100vw-3rem)] overflow-hidden rounded-xl border border-fog-200 bg-white p-1 shadow-[0_12px_32px_rgba(0,0,0,0.2)] dark:border-white/10 dark:bg-coal-raised"
                      >

                        <button
                          type="button"
                          role="menuitem"
                          disabled={!filterActionRooms.length || filterActionBusy}
                          onClick={muteFilterRooms}
                          className="flex min-h-8 w-full items-center gap-1.5 rounded-xl px-2 text-left text-xs font-medium text-ink-800 transition hover:bg-fog-100 disabled:opacity-50 dark:text-neutral-100 dark:hover:bg-white/5"
                        >
                          {filterActionIsMuted ? <FiBell size={14} /> : <FiBellOff size={14} />}
                          {filterActionBusy ? "Updating…" : filterActionIsMuted ? "Unmute" : "Mute"}
                        </button>
                        {filterActionList && (
                          <button
                            type="button"
                            role="menuitem"
                            disabled={filterActionBusy}
                            onClick={deleteHomeFilter}
                            className="flex min-h-8 w-full items-center gap-1.5 rounded-xl px-2 text-left text-xs font-medium text-red-600 transition hover:bg-red-500/5 disabled:opacity-50 dark:text-red-400"
                          >
                            <FiTrash2 size={14} />Delete
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  <section aria-label="Conversations">
                    {roomsLoadError && (
                      <p
                        role="status"
                        className="py-4 text-center text-sm text-ink-600 dark:text-neutral-300"
                      >
                        {roomsLoadError}{" "}
                        <button
                          type="button"
                          onClick={() => {
                            loadRooms();
                            if (!socket.connected) socket.connect();
                          }}
                          className="ml-1 font-semibold text-iris-600 dark:text-iris-300"
                        >
                          Retry
                        </button>
                      </p>
                    )}
                    {homeRooms.length ? (
                      <ul className="space-y-1.5">
                        {homeRooms.map((room) => {
                          const direct = isDirectRoom(room);
                          const preview = roomPreviews[room.name];
                          const subtitle = room.kicked
                            ? "You were removed from this group"
                            : preview
                              ? preview.text ||
                                (preview.voice
                                  ? "🎤 Voice message"
                                  : preview.attachment
                                    ? preview.attachment.image
                                      ? "📷 Photo"
                                      : `📎 ${preview.attachment.name}`
                                    : "Message")
                              : "";

                          return (
                            <li key={room.name}>
                              <button
                                type="button"
                                data-chat-selection-row="home"
                                aria-pressed={selectedHomeChatNames.includes(room.name)}
                                onClick={() => {
                                  if (homeLongPress.current.fired) {
                                    homeLongPress.current.fired = false;
                                    return;
                                  }
                                  if (selectedHomeChatNames.length) {
                                    setSelectedHomeChatNames((previous) => previous.includes(room.name)
                                      ? previous.filter((name) => name !== room.name)
                                      : [...previous, room.name]);
                                    return;
                                  }
                                  joinRoom(room);
                                }}
                                onPointerDown={(event) =>
                                  beginHomeLongPress(room, event)
                                }
                                onPointerMove={moveHomeLongPress}
                                onPointerUp={endHomeLongPress}
                                onPointerLeave={endHomeLongPress}
                                onPointerCancel={endHomeLongPress}
                                onContextMenu={(event) => {
                                  event.preventDefault();
                                  endHomeLongPress();
                                  if (!room.kicked) {
                                    homeLongPress.current.fired = true;
                                    setSelectedHomeChatNames((previous) => previous.includes(room.name) ? previous : [...previous, room.name]);
                                  }
                                }}
                                className={`group flex min-h-[68px] w-full items-center gap-2.5 rounded-xl px-2.5 py-2.5 text-left transition-colors duration-150 ${selectedHomeChatNames.includes(room.name) ? "bg-iris-500/15 dark:bg-iris-500/20" : "bg-transparent hover:bg-ink-900/[0.035] dark:hover:bg-white/[0.04]"}`}
                              >
                                <span className="relative flex shrink-0">
                                  {direct ? (
                                    <Avatar
                                      name={
                                        room.peerUsername || room.displayName
                                      }
                                      avatar={room.peerAvatar}
                                      size={44}
                                    />
                                  ) : (
                                    <RoomIcon icon={room.icon} size={44} />
                                  )}
                                </span>

                                <span className="min-w-0 flex-1">
                                  <span className="flex min-w-0 items-center gap-2">
                                    <span className="min-w-0 flex-1 truncate text-[0.9375rem] font-semibold">
                                      {chatTitle(room)}
                                    </span>
                                    {preview?.timestamp && (
                                      <span
                                        className={`shrink-0 text-[0.6875rem] ${room.unreadCount > 0 ? "font-semibold text-iris-600 dark:text-iris-300" : "text-ink-500 dark:text-neutral-500"}`}
                                      >
                                        {formatTime(preview.timestamp)}
                                      </span>
                                    )}
                                  </span>
                                  <span className="mt-0.5 flex min-w-0 items-center gap-2">
                                    <span className="min-w-0 flex-1 truncate text-[0.8125rem] leading-5 text-ink-600/80 dark:text-neutral-400">
                                      {subtitle}
                                    </span>
                                    {(room.pinned || room.muted) && (
                                      <span className="inline-flex shrink-0 items-center gap-1 text-ink-500 dark:text-neutral-400">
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
                                    {(room.unreadCount || 0) > 0 && (
                                      <span className="grid h-5 min-w-5 place-items-center rounded-full bg-iris-600 px-1 text-[0.6875rem] font-bold text-ink-950">
                                        {room.unreadCount > 99
                                          ? "99+"
                                          : room.unreadCount}
                                      </span>
                                    )}
                                  </span>
                                </span>
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    ) : (
                      !roomsLoadError && (
                        <div className="px-6 py-14 text-center">
                          <p className="text-sm text-ink-600 dark:text-neutral-400">
                            {homeFilter === "groups"
                              ? "No groups yet"
                              : homeFilter === "unread"
                                ? "No unread chats"
                                : "No chats yet"}
                          </p>
                        </div>
                      )
                    )}
                  </section>
                </div>
              </main>
              <nav
                ref={quickActionsRef}
                aria-label="Quick actions"
                className="absolute bottom-[calc(var(--safe-bottom)+5rem)] right-7 z-20 sm:right-6"
              >
                {quickActionsOpen && (
                  <div className="absolute bottom-full right-0 mb-3 flex flex-col items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        tapHaptic();
                        setDirectUsername("");
                        setDirectLookup(null);
                        setShowDirectMessage(true);
                        setQuickActionsOpen(false);
                      }}
                      aria-label="New direct chat"
                      title="New direct chat"
                      className="grid h-12 w-12 place-items-center rounded-full bg-iris-600 text-ink-950 shadow-[0_2px_8px_rgba(125,211,252,0.12)] transition hover:brightness-105 active:scale-95 sm:h-[52px] sm:w-[52px]"
                    >
                      <FiMessageCircle size={21} />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        tapHaptic();
                        setShowCreate(true);
                        setQuickActionsOpen(false);
                      }}
                      aria-label="Create group"
                      title="Create group"
                      className="grid h-12 w-12 place-items-center rounded-full bg-iris-600 text-ink-950 shadow-[0_2px_8px_rgba(125,211,252,0.12)] transition hover:brightness-105 active:scale-95 sm:h-[52px] sm:w-[52px]"
                    >
                      <FiUsers size={21} />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        tapHaptic();
                        setShowJoinPrivate(true);
                        setQuickActionsOpen(false);
                      }}
                      aria-label="Join group with ID"
                      title="Join group with ID"
                      className="grid h-12 w-12 place-items-center rounded-full bg-iris-600 text-ink-950 shadow-[0_2px_8px_rgba(125,211,252,0.12)] transition hover:brightness-105 active:scale-95 sm:h-[52px] sm:w-[52px]"
                    >
                      <FiLogIn size={21} />
                    </button>
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => { tapHaptic(); setQuickActionsOpen((open) => !open); }}
                  aria-label={
                    quickActionsOpen
                      ? "Close quick actions"
                      : "Open quick actions"
                  }
                  aria-expanded={quickActionsOpen}
                  title="New chat or group"
                  className="grid h-14 w-14 place-items-center rounded-2xl bg-iris-600 text-ink-950 shadow-[0_3px_10px_rgba(125,211,252,0.14)] transition hover:brightness-105 active:scale-95"
                >
                  {quickActionsOpen ? (
                    <FiX size={22} />
                  ) : (
                    <BsFillChatLeftDotsFill size={25} />
                  )}
                </button>
              </nav>
            </div>
          )}
        </div>
      </section>

      {/* Modals */}
      {groupMember && (
        <Modal
          hideHeader
          hideCloseButton
          title="Member profile"
          onClose={() => setGroupMember(null)}
        >
          <RoomMemberPage
            key={`${groupMember.room}:${groupMember.id}`}
            compact
            initialProfile={groupMember.profile}
            initialRoom={groupMember.roomDetails}
            initialViewerAdmin={
              rooms.find((room) => room.name === groupMember.room)?.isAdmin
            }
            userId={groupMember.id}
            roomName={groupMember.room}
            viewerId={user?.id}
            token={token}
            onBack={() => setGroupMember(null)}
            onChanged={loadRooms}
            onDirectMessage={async (profile) => {
              const data = await apiFetch(
                `/api/users/lookup?username=${encodeURIComponent(profile.username)}`,
                { token },
              );
              if (String(data.user?.id) !== String(profile.id))
                throw new Error(
                  "This username changed. Please open the member profile again.",
                );
              if (data.status === "accepted")
                await startDirectMessage(data.user.username, data.user.id);
              else {
                setGroupMember(null);
                setDirectUsername(data.user.username);
                setDirectLookup(data);
                setShowDirectMessage(true);
              }
            }}
          />
        </Modal>
      )}
      {showCreate && (
        <CreatePrivateRoomModal
          createPrivateRoom={createPrivateRoom}
          onClose={() => setShowCreate(false)}
        />
      )}

      {createHomeFilterOpen && (
        <HomeFilterModal
          token={token}
          rooms={rooms}
          viewer={user}
          onSave={saveHomeFilter}
          onClose={() => setCreateHomeFilterOpen(false)}
        />
      )}

      {showJoinPrivate && (
        <JoinPrivateRoomModal
          token={token}
          onJoin={joinPrivateRoomRequest}
          onClose={() => setShowJoinPrivate(false)}
        />
      )}

      {showDirectMessage && (
        <DirectMessageModal
          token={token}
          initialUsername={directUsername}
          initialResult={directLookup}
          onStart={startDirectMessage}
          onClose={() => setShowDirectMessage(false)}
        />
      )}
      {forwardingMessage && (
        <ForwardMessageModal
          rooms={rooms}
          busy={forwardBusy}
          onForward={forwardMessage}
          onClose={() => {
            if (!forwardBusy) setForwardingMessage(null);
          }}
        />
      )}

      {roomConfirmation && (
        <ConfirmationDialog
          title={
            roomConfirmation.type === "clear" ? "Clear chat?" : "Leave group?"
          }
          confirmLabel={
            roomConfirmation.type === "clear" ? "Clear chat" : "Leave group"
          }
          busyLabel={
            roomConfirmation.type === "clear" ? "Clearing…" : "Leaving…"
          }
          busy={confirmingRoomAction}
          error={roomConfirmationError}
          icon={roomConfirmation.type}
          onConfirm={confirmRoomAction}
          onClose={() => {
            if (!confirmingRoomAction) setRoomConfirmation(null);
          }}
        >
          {roomConfirmation.type === "clear" ? (
            <p>
              Clear your messages in{" "}
              <strong>{chatTitle(roomConfirmation.room)}</strong>? The chat
              stays. Others keep their messages.
            </p>
          ) : (
            <>
              <p>
                Leave <strong>{chatTitle(roomConfirmation.room)}</strong>? Your
                history will be cleared. Others keep theirs.
              </p>
              {roomConfirmation.isOwner && (
                <p className="mt-2">
                  Ownership passes to another admin or member.
                </p>
              )}
            </>
          )}
        </ConfirmationDialog>
      )}

      {clearHistoryTarget && (
        <div
          className="fixed inset-0 z-[80] flex items-end justify-center bg-black/55 dialog-inset sm:items-center"
          role="dialog"
          aria-modal="true"
          aria-labelledby="clear-history-title"
        >
          <button
            type="button"
            disabled={deletingChatForMe}
            className="absolute inset-0"
            aria-label="Cancel deleting chat"
            onClick={() => setClearHistoryTarget(null)}
          />
          <section className="relative max-h-full w-full max-w-sm overflow-y-auto rounded-3xl border border-fog-200 bg-white p-4 shadow-2xl sm:p-6 dark:border-white/10 dark:bg-coal-raised">
            <h2
              id="clear-history-title"
              className="font-display text-lg font-bold text-ink-900 dark:text-white"
            >
              Delete this chat?
            </h2>
            <p className="mt-2 text-sm leading-6 text-ink-600 dark:text-neutral-300">
              Delete{" "}
              <span className="font-semibold text-ink-800 dark:text-white">
                {chatTitle(clearHistoryTarget)}
              </span>{" "}
              for you? Others keep their messages. New messages bring the chat
              back.
            </p>
            <div className="mt-6 flex items-center justify-end gap-3">
              <button
                type="button"
                disabled={deletingChatForMe}
                onClick={() => setClearHistoryTarget(null)}
                className="rounded-xl px-4 py-2.5 text-sm font-semibold text-ink-700 transition hover:bg-fog-100 disabled:opacity-50 dark:text-neutral-200 dark:hover:bg-white/10"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingChatForMe}
                onClick={clearHistory}
                className="rounded-xl bg-red-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-red-700 disabled:opacity-50"
              >
                {deletingChatForMe ? "Deleting…" : "Delete chat"}
              </button>
            </div>
          </section>
        </div>
      )}
      {deleteHistoryTarget && (
        <div
          className="fixed inset-0 z-[80] flex items-end justify-center bg-black/55 dialog-inset sm:items-center"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-history-title"
        >
          <section className="relative max-h-full w-full max-w-sm overflow-y-auto rounded-3xl border border-fog-200 bg-white p-4 shadow-2xl sm:p-6 dark:border-white/10 dark:bg-coal-raised">
            <h2
              id="delete-history-title"
              className="font-display text-lg font-bold text-ink-900 dark:text-white"
            >
              Delete chat history for everyone?
            </h2>
            <p className="mt-2 text-sm leading-6 text-ink-600 dark:text-neutral-300">
              Permanently delete all messages and files in{" "}
              <span className="font-semibold text-ink-800 dark:text-white">
                {chatTitle(deleteHistoryTarget)}
              </span>{" "}
              for everyone? The chat stays. This cannot be undone.
            </p>
            <div className="mt-6 flex items-center justify-end gap-3">
              <button
                type="button"
                disabled={deletingHistory}
                onClick={() => setDeleteHistoryTarget(null)}
                className="rounded-xl px-4 py-2.5 text-sm font-semibold text-ink-700 hover:bg-fog-100 disabled:opacity-50 dark:text-neutral-200 dark:hover:bg-white/10"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingHistory}
                onClick={deleteHistoryForEveryone}
                className="rounded-xl bg-red-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-50"
              >
                {deletingHistory ? "Deleting…" : "Delete for everyone"}
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

Chat.propTypes = {
  user: PropTypes.object,
  token: PropTypes.string,
  onProfileChange: PropTypes.func,
  toggleTheme: PropTypes.func,
  themeMode: PropTypes.string,
  setThemeMode: PropTypes.func,
  fontSizeMode: PropTypes.string,
  setFontSizeMode: PropTypes.func,
  onCheckUpdate: PropTypes.func,
  onLogout: PropTypes.func,
};

export default Chat;
