import { ownReaction, projectReaction } from "../lib/reactionState";
import { useActions } from "../lib/useActions";
import { navigateScreen } from "../lib/screenMotion";
import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import HomeFilterPager from "../utility/HomeFilterPager";
import MotionPanel from "../utility/MotionPanel";
import { AnimatePresence } from "framer-motion";
import { animateInteraction, motionAllowed, motionTiming } from "../lib/motion";
import PrivateConversation from "../utility/MlsRoom";
import {
  useState,
  useLayoutEffect,
  useEffect,
  useRef,
  useCallback,
  useMemo,
  memo,
} from "react";
import useMlsDirectory, { requireMls } from "../lib/useMlsDirectory";
import { listenForMlsUpdates } from "../lib/mlsDelivery";
import PropTypes from "prop-types";
import { Capacitor } from "@capacitor/core";
import { tapHaptic } from "../lib/feedback";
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
import { apiFetch, apiRead } from "../lib/api";
import { useConfirm } from "../lib/confirmation";
import { formatLastSeen, formatTime } from "../lib/config";
import socket from "../socket";
import ChatSelectionBar from "../utility/ChatSelectionBar";
import NotificationsPopover from "../utility/NotificationsPopover";
import HomeSearchPage from "../utility/HomeSearchPage";
import HomeFilterModal from "../utility/HomeFilterModal";
import Messages, { Ticks } from "../utility/Messages";
import InputBox from "../utility/InputBox";
import CreatePrivateRoomModal from "../utility/CreatePrivateRoomModal";
import JoinPrivateRoomModal from "../utility/JoinPrivateRoomModal";
import ProfilePage from "../utility/ProfilePage";
import SettingsPage from "../utility/SettingsPage";
import {
  cacheSentMedia,
  removeCachedAttachment,
  setAttachmentAccount,
} from "../lib/attachmentCache";
import {
  currentSessionToken,
  isFirebaseToken,
  reportUnauthorized,
  sessionIsInvalid,
} from "../lib/sessionToken";
import { openChatStorage } from "../lib/localDb";
import { loadMessageHistory } from "../lib/messageHistory";
import { createOutbox, newOperationId } from "../lib/outbox";
import {
  applyCanonicalMessage,
  applyMessageDelta,
  mergeCanonicalMessage,
  projectOutbox,
} from "../lib/messageState";
import { createChatSync } from "../lib/chatSync";
import {
  compareHistory,
  hasHistoryOverlap,
  mergeHistory,
} from "../lib/historyWindow";
import { searchCachedMessages } from "../lib/localSearch";
import { matchesMessage } from "../lib/timelineView";
import ContactPage from "../utility/ContactPage";
import ConfirmationDialog from "../utility/ConfirmationDialog";
import RoomMemberPage from "../utility/RoomMemberPage";
import Modal from "../utility/Modal";
import Avatar from "../utility/Avatar";
import RoomIcon from "../utility/RoomIcon";
import DirectMessageModal from "../utility/DirectMessageModal";
import ForwardMessageModal from "../utility/ForwardMessageModal";
import PrivateRoomPage from "../utility/PrivateRoomPage";
import {
  startPushNotifications,
  clearChatNotification,
  setForegroundNotificationAccount,
  setChatNotificationPolicy,
} from "../lib/pushNotifications";
import { chatTitle } from "../lib/chatTitle";
import { conversationRows, matchesSource } from "../lib/conversationRows";
import useDevicePrivacyReady from "../lib/chatLocks";
import { messageLabel } from "../lib/messageLabel";
import {
  chatAuthorized,
  ordinaryChat,
  ordinaryItems,
} from "../lib/chatLockPolicy";
import { useMessageClipboard } from "../lib/useMessageClipboard";

const APP_TITLE = "Whisper";

const deletedPlaceholder = (
  message,
  deletedByUserId = message.deletedByUserId,
  deletedByUsername = message.deletedByUsername,
) => ({
  _id: message._id,
  room: message.room,
  user: message.user,
  userId: message.userId,
  timestamp: message.timestamp,
  deleted: true,
  deletedByUserId,
  deletedByUsername,
  deletedByAdmin: Boolean(message.deletedByAdmin),
});

const MlsRoom =
  requireMls || import.meta.env.MODE === "mls-stage"
    ? PrivateConversation
    : null;
const protectedRoom = (room) =>
  room.protocol === "matrix" || room.protocol === "mls";
const selectableChat = (room) =>
  !room.kicked &&
  (!protectedRoom(room) ||
    (room.protocol === "mls" &&
      room.source === room.name &&
      room.encryptedRoom));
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
    /* empty */
  }
};

function CountBadge({ count, className }) {
  const ref = useRef(null);
  const previous = useRef(count);
  useLayoutEffect(() => {
    if (count && count !== previous.current)
      animateInteraction(
        ref.current,
        [
          { scale: ".94", opacity: 0.7 },
          { scale: "1", opacity: 1 },
        ],
        150,
      );
    previous.current = count;
  }, [count]);
  return count > 0 ? (
    <span ref={ref} className={className}>
      {count > 99 ? "99+" : count}
    </span>
  ) : null;
}

const ConversationRow = memo(function ConversationRow({
  room,
  preview,
  selected,
  actions,
  virtualIndex,
  start,
  measure,
  last,
}) {
  if (room.protocol === "mls") preview = room.securePreview;
  const direct = isDirectRoom(room);
  const sender = room.protocol === "mls" ? preview?.userId : preview?.senderId;
  const outgoing =
    sender &&
    String(sender) === String(actions.current.owner) &&
    !room.kicked &&
    !preview.system &&
    !preview.deleted;
  const subtitle = room.kicked
    ? "You were removed from this group"
    : preview
      ? messageLabel(preview) ||
        preview.text ||
        (preview.voice
          ? "🎤 Voice message"
          : preview.attachment
            ? preview.attachment.image
              ? "📷 Photo"
              : `📎 ${preview.attachment.name}`
            : "Message")
      : "";

  return (
    <li
      data-room={room.name}
      ref={measure}
      data-index={virtualIndex}
      className={
        measure
          ? `home-chat-window-row ${last ? "" : "pb-1.5"}`
          : selected ? "" : "conversation-row"
      }
      style={measure ? { transform: `translateY(${start}px)` } : undefined}
    >
      <button
        type="button"
        data-chat-selection-row="home"
        aria-pressed={selected}
        onClick={() => actions.current.open(room)}
        onPointerDown={(event) => actions.current.begin(room, event)}
        onPointerMove={(event) => actions.current.move(event)}
        onPointerUp={() => actions.current.end()}
        onPointerLeave={() => actions.current.end()}
        onPointerCancel={() => actions.current.end()}
        onContextMenu={(event) => actions.current.context(room, event)}
        className={`selection-band group flex min-h-[68px] w-full items-center gap-3 px-0 py-2.5 text-left transition-colors duration-150 ${selected ? "bg-transparent" : "rounded-xl bg-transparent hover:bg-ink-900/[0.035] dark:hover:bg-white/[0.04]"}`}
      >
        <span className="relative flex shrink-0">
          {direct ? (
            <Avatar
              name={room.peerUsername || room.displayName}
              avatar={room.peerAvatar}
              size={45}
            />
          ) : (
            <RoomIcon icon={room.icon} size={45} />
          )}
        </span>

        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 items-center gap-2">
            <span className="min-w-0 flex-1 truncate ui-heading font-medium capitalize">
              {chatTitle(room)}
            </span>
            {preview?.timestamp && (
              <span
                className={`shrink-0 text-xs ${room.unreadCount > 0 ? "font-semibold text-iris-600 dark:text-iris-300" : "text-ink-500 dark:text-neutral-500"}`}
              >
                {formatTime(preview.timestamp)}
              </span>
            )}
          </span>
          <span className="mt-0.5 flex min-w-0 items-center gap-1">
            {outgoing && <Ticks home msg={{ ...preview, userId: sender }} />}
            <span className="min-w-0 flex-1 truncate text-[0.975rem] leading-snug text-ink-600/80 dark:text-neutral-400">
              {room.protocol === "mls" && preview
                ? subtitle
                : import.meta.env.MODE === "mls-stage"
                  ? protectedRoom(room)
                    ? room.protocol === "mls"
                      ? "Private · MLS staging"
                      : "Private · Unavailable"
                    : "Legacy · " + (subtitle || "Server-readable")
                  : subtitle || "No messages yet"}
            </span>
            {(room.pinned || room.muted) && (
              <span className="inline-flex shrink-0 items-center gap-1 text-ink-500 dark:text-neutral-400">
                {room.pinned && (
                  <LuPin
                    size={15}
                    aria-label="Pinned chat"
                    title="Pinned chat"
                  />
                )}
                {room.muted && (
                  <FiBellOff
                    size={15}
                    aria-label="Muted notifications"
                    title="Muted notifications"
                  />
                )}
              </span>
            )}
            <CountBadge
              count={room.unreadCount || 0}
              className="grid h-5 min-w-5 place-items-center rounded-full bg-iris-600 px-1 text-[0.6875rem] font-bold text-ink-950"
            />
          </span>
        </span>
      </button>
    </li>
  );
});

function HomeConversationList({
  rooms,
  previews,
  selected,
  actions,
  scrollRef,
  listRef,
  initialScroll,
}) {
  const windowed = rooms.length > 50;
  const [focused, setFocused] = useState(null);
  const focusedIndex = focused
    ? rooms.findIndex((room) => room.name === focused)
    : -1;
  const virtualizer = useVirtualizer({
    enabled: windowed,
    count: rooms.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 76,
    initialOffset: initialScroll,
    getItemKey: useCallback((index) => rooms[index].name, [rooms]),
    overscan: 6,
    rangeExtractor: useCallback(
      (range) => {
        const indexes = defaultRangeExtractor(range);
        if (focusedIndex >= 0 && !indexes.includes(focusedIndex))
          indexes.push(focusedIndex);
        return indexes;
      },
      [focusedIndex],
    ),
  });

  return (
    <ul
      ref={listRef}
      className={windowed ? "relative [overflow-anchor:none]" : "space-y-1.5"}
      style={windowed ? { height: virtualizer.getTotalSize() } : undefined}
      onFocusCapture={(event) => {
        if (windowed)
          setFocused(event.target.closest("[data-room]")?.dataset.room);
      }}
      onBlurCapture={(event) => {
        if (windowed && !event.currentTarget.contains(event.relatedTarget))
          setFocused(null);
      }}
    >
      {windowed
        ? virtualizer.getVirtualItems().map(({ index, start, key }) => {
            const room = rooms[index];
            return (
              <ConversationRow
                key={key}
                room={room}
                preview={previews[room.name]}
                actions={actions}
                selected={selected.has(room.name)}
                start={start}
                virtualIndex={index}
                last={index === rooms.length - 1}
                measure={virtualizer.measureElement}
              />
            );
          })
        : rooms.map((room) => (
            <ConversationRow
              key={room.name}
              room={room}
              preview={previews[room.name]}
              selected={selected.has(room.name)}
              actions={actions}
            />
          ))}
    </ul>
  );
}

function RoomActivity({
  currentRoom,
  userId,
  direct,
  peerStatus,
  activePeerOnline,
}) {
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
      setTypingUsers((previous) =>
        previous[event.source]?.userId === event.userId &&
        previous[event.source]?.username === event.username
          ? previous
          : {
              ...previous,
              [event.source]: {
                userId: event.userId,
                username: event.username,
              },
            },
      );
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
    socket.on("typing", onTyping);
    socket.on("disconnect", onDisconnect);
    return () => {
      socket.off("typing", onTyping);
      socket.off("disconnect", onDisconnect);
      timers.forEach(clearTimeout);
    };
  }, [currentRoom]);
  const typingNames = [
    ...new Set(
      Object.values(typingUsers)
        .filter((entry) => String(entry.userId) !== String(userId))
        .map((entry) => entry.username),
    ),
  ];
  const typingStatus = typingNames.length
    ? direct
      ? "typing…"
      : typingNames.length === 1
        ? `${typingNames[0]} is typing…`
        : `${typingNames.slice(0, 2).join(", ")} are typing…`
    : "";

  const status = typingStatus || peerStatus;
  const color =
    typingStatus || activePeerOnline
      ? "text-iris-600 dark:text-iris-300"
      : "text-ink-800 dark:text-neutral-400";
  return (
    <span
      className={`grid min-w-0 text-xs ${direct ? "ml-0.5 leading-none" : ""}`}
    >
      <AnimatePresence initial={false}>
        {status && (
          <MotionPanel
            as="span"
            key={typingStatus ? "typing" : "presence"}
            fromScale={1}
            duration={motionTiming.icon / 1000}
            className={`col-start-1 row-start-1 truncate ${color} ${direct && (typingStatus || activePeerOnline) ? "font-medium" : ""}`}
          >
            {typingStatus ? (
              <span className="motion-typing">{typingStatus}</span>
            ) : (
              peerStatus
            )}
          </MotionPanel>
        )}
      </AnimatePresence>
    </span>
  );
}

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
  const [rooms, setRooms] = useState([]);
  const [homeFilter, setHomeFilter] = useState("all");
  const homeFilterStorageKey = `whisperHomeFilters:${user?.id || "local"}`;
  const [homeFilterLists, setHomeFilterLists] = useState(() => {
    const saved = readCache(homeFilterStorageKey, []);
    return Array.isArray(saved)
      ? saved.filter((item) => item?.id && item?.name)
      : [];
  });
  const [createHomeFilterOpen, setCreateHomeFilterOpen] = useState(false);
  const [filterActionId, setFilterActionId] = useState("");
  const [filterActionPosition, setFilterActionPosition] = useState({
    left: 0,
    top: 0,
  });
  const [filterActionBusy, setFilterActionBusy] = useState(false);
  const filterLongPressTimerRef = useRef(null);
  const filterLongPressedRef = useRef(false);
  const filterBarRef = useRef(null);
  const [homeSearchOpen, setHomeSearchOpen] = useState(false);
  const [searchMessageTarget, setSearchMessageTarget] = useState(null);
  const [olderCursor, setOlderCursor] = useState(null);
  const [newerCursor, setNewerCursor] = useState(null);
  const [loadingPage, setLoadingPage] = useState(false);
  const [pageError, setPageError] = useState("");
  const [chatMatches, setChatMatches] = useState(null);
  const [savedMatches, setSavedMatches] = useState(null);
  const [searchLoadingMore, setSearchLoadingMore] = useState(false);
  const [searchPageError, setSearchPageError] = useState("");
  const searchRequestRef = useRef(null);
  const searchPagePendingRef = useRef(false);
  const [historyRevision, setHistoryRevision] = useState(0);
  const pageRequestRef = useRef(null);
  const newerCursorRef = useRef(null);
  newerCursorRef.current = newerCursor;
  const searchKeyboardVisible = useRef(false);
  const [roomPreviews, setRoomPreviews] = useState({});
  const previewsRef = useRef(roomPreviews);
  previewsRef.current = roomPreviews;
  const [currentRoom, setCurrentRoom] = useState("");
  const historyOnlyRoom = useRef("");
  const [mlsEntry, setMlsEntry] = useState(null);
  const locks = useDevicePrivacyReady();
  const mlsHidden = locks.locked;
  const mls = useMlsDirectory(user?.id, token, mlsHidden);
  const [pushTarget, setPushTarget] = useState("");
  useEffect(() => {
    if (!pushTarget || !mls.directory) return;
    const entry = mls.directory.rows.find((row) => row.source === pushTarget);
    if (entry && ordinaryChat(locks.locked, entry.source)) setMlsEntry(entry);
    else if (!entry) void enterRoomRef.current(pushTarget);
    setPushTarget("");
  }, [pushTarget, mls.directory, locks.locked]);
  useEffect(() => {
    const directory = mls.directory;
    if (!requireMls || !directory) return;
    return listenForMlsUpdates(directory, socket);
  }, [mls.directory]);
  const chatAccess = useRef(locks);
  chatAccess.current = locks;
  const ordinaryRooms = rooms;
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
  const requestActions = useActions();
  const preferencesRef = useRef(user?.notificationSettings);
  preferencesRef.current = user?.notificationSettings;
  const [privateRoomPage, setPrivateRoomPage] = useState("");
  const [presence, setPresence] = useState({});
  const [lastSeen, setLastSeen] = useState({});
  const [notifications, setNotifications] = useState([]);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [notificationTab, setNotificationTab] = useState("activity");
  const [profiles, setProfiles] = useState({});
  const [viewProfileId, setViewProfileId] = useState(null);
  const [groupMember, setGroupMember] = useState(null);
  const [editingMessage, setEditingMessage] = useState(null);
  const [replyingTo, setReplyingTo] = useState(null);
  const [forwardingMessage, setForwardingMessage] = useState(null);
  const clipboard = useMessageClipboard(
    user?.id,
    token,
    locks.locked?.has(currentRoom) ? currentRoom : "",
  );
  const [forwardBusy, setForwardBusy] = useState(false);
  const deletingRoomRef = useRef(false);
  const [clearHistoryTarget, setClearHistoryTarget] = useState(null);
  const [selectedHomeChatNames, setSelectedHomeChatNames] = useState([]);
  const selectedHomeChatSet = useMemo(
    () => new Set(selectedHomeChatNames),
    [selectedHomeChatNames],
  );
  const homeRowActionsRef = useRef(null);
  const chatPreferences = useActions();
  const reactions = useActions();
  const [deletingChatForMe, setDeletingChatForMe] = useState(false);
  const [deleteHistoryTarget, setDeleteHistoryTarget] = useState(null);
  const [deletingHistory, setDeletingHistory] = useState(false);
  const [roomConfirmation, setRoomConfirmation] = useState(null);
  const [confirmingRoomAction, setConfirmingRoomAction] = useState(false);
  const [roomConfirmationError, setRoomConfirmationError] = useState("");

  const roomRef = useRef("");
  const tokenRef = useRef(token);
  const connectedTokenRef = useRef(null);
  const requestedProfiles = useRef(new Set());
  const profileVersionsRef = useRef(new Map());
  const accountRef = useRef(null);
  const notificationsRef = useRef(null);

  const privateRoomPageRef = useRef("");
  const showProfileRef = useRef(false);
  const roomsRef = useRef([]);
  const mutedRoomsRef = useRef(new Set(user?.mutedRooms || []));
  useEffect(() => {
    const directory = mls.directory;
    if (!directory) return;
    const received = ({ detail: { entry, label } }) => {
      const prefs = preferencesRef.current;
      if (
        !directory.rows.includes(entry) ||
        document.hidden ||
        prefs?.enabled === false ||
        prefs?.previews === false ||
        (entry.isDirect ? prefs?.direct : prefs?.rooms) === false ||
        mutedRoomsRef.current.has(entry.name) ||
        mutedRoomsRef.current.has(entry.source)
      )
        return;
      const title = prefs?.sender === false ? "Whisper" : entry.displayName;
      notify.message(`${title}: ${label}`, {
        toastId: `message-${entry.name}`,
      });
    };
    directory.events.addEventListener("received-media", received);
    return () =>
      directory.events.removeEventListener("received-media", received);
  }, [mls.directory]);
  const profilesRef = useRef({});
  const loadRoomsRef = useRef(() => {});
  const loadRequestsRef = useRef(() => {});
  const requestsSequenceRef = useRef(0);
  const seenNotices = useRef(new Set());
  const incomingNoticeHandlerRef = useRef(() => {});
  const enterRoomRef = useRef(() => {});
  const homeLongPress = useRef({ timer: null, fired: false });
  const historyVersionRef = useRef({});
  const historyCacheRef = useRef(new Map());
  const storageCacheRef = useRef({ files: null, savedAt: 0, revision: 0 });
  useEffect(() => () => historyCacheRef.current.clear(), [user?.id]);
  const historyGenerationRef = useRef(0);
  const pendingChatPreferencesRef = useRef(chatPreferences.pending);
  pendingChatPreferencesRef.current = chatPreferences.pending;
  const receivedMessagesRef = useRef({ sequence: 0, versions: {} });
  const arrivalHandler = useRef(null);
  const outboxRef = useRef(null);
  const [outboxJobs, setOutboxJobs] = useState([]);
  const localDbRef = useRef(null);
  const readSearchStorage = useCallback(() => localDbRef.current, []);
  const chatSyncRef = useRef(null);
  const syncFallbackRef = useRef(false);
  const syncUiRef = useRef(null);
  const syncedRoomsRef = useRef(new Map());
  const syncSocketRef = useRef(null);
  const restoredCursorRef = useRef(undefined);
  const lastReadRef = useRef("");
  const [localReady, setLocalReady] = useState(false);
  const renderedRoomRef = useRef("");
  const pagedHistoryRef = useRef(false);
  const recentHeadsRef = useRef(new Map());
  const onlineRefreshAtRef = useRef(0);
  const olderCursorRef = useRef(null);
  olderCursorRef.current = olderCursor;
  const timelineRef = useRef(messages);
  timelineRef.current = messages;
  const roomsFetchedRef = useRef(false);
  const requestsFetchedRef = useRef(false);
  const mountedRef = useRef(false);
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

  const writeLocal = useCallback((operation) => {
    return localDbRef.current?.then(operation).catch(() => {
      if (mountedRef.current)
        notify.warning("Whisper couldn't update local chat storage.", {
          toastId: "local-chat-storage",
        });
    });
  }, []);

  const removeLocalHistory = useCallback(
    (room) => {
      void writeLocal((store) => store.removeHistory(room));
    },
    [writeLocal],
  );

  useEffect(() => {
    if (!user?.id) return undefined;
    let active = true;
    mountedRef.current = true;
    const opening = openChatStorage(user.id);
    localDbRef.current = opening;
    opening
      .then((store) => store.readInbox({ withCursor: true }))
      .then(({ conversations, profiles, requests, pending, cursor }) => {
        if (!active) return;
        restoredCursorRef.current = cursor;
        setAttachmentAccount(user.id);
        if (!roomsFetchedRef.current) {
          syncedRoomsRef.current = new Map(
            conversations
              .filter((room) => room.syncId)
              .map((room) => [room.syncId, room.name]),
          );
          mutedRoomsRef.current = new Set(
            conversations.filter((room) => room.muted).map((room) => room.name),
          );
          setRooms(conversations);
          setRoomPreviews((previous) => ({
            ...Object.fromEntries(
              conversations
                .filter((room) => room.preview)
                .map((room) => [room.name, room.preview]),
            ),
            ...previous,
          }));
          if (conversations.length) setRoomsLoadError("");
        }
        if (!requestsFetchedRef.current) setMessageRequests(requests);
        for (const profile of profiles)
          requestedProfiles.current.add(String(profile.id));
        setProfiles((previous) => ({
          ...Object.fromEntries(
            profiles.map((profile) => [String(profile.id), profile]),
          ),
          ...previous,
        }));
        const legacy = pending
          .filter((row) => row.clientMessageId && row.room && row.text)
          .sort((a, b) => compareHistory(a, b));
        if (legacy.length)
          outboxRef.current
            ?.enqueue(
              legacy.map((row) => ({
                job: {
                  id: row.clientMessageId,
                  room: row.room,
                  display: row,
                  queuedAt: Date.parse(row.timestamp) || Date.now(),
                  command: {
                    kind: "text",
                    text: row.text,
                    replyToId: row.replyToId || row.replyTo?.id,
                  },
                },
              })),
              { restoring: true },
            )
            .catch(() => {
              if (active)
                notify.warning(
                  "Some older pending messages couldn’t be restored.",
                  { toastId: "restore-outbox" },
                );
            });
        setLocalReady(true);
      })
      .catch(() => {
        if (active)
          notify.warning(
            "Whisper couldn't open local chat storage. Online chat is still available.",
            { toastId: "local-chat-storage" },
          );
      });
    return () => {
      active = false;
      mountedRef.current = false;
    };
  }, [user?.id]);

  useEffect(() => {
    const account = user?.id;
    if (!account) return undefined;
    const outbox = createOutbox({
      account,
      storage: () => localDbRef.current,
      ...(requireMls && { online: () => false }),
      send: (body, signal) =>
        apiFetch("/api/messages/command", {
          method: "POST",
          token: tokenRef.current,
          body,
          signal,
          timeout: 60000,
        }),
      sendMedia: (body, signal, uploadProgress) =>
        apiFetch("/api/messages/command/media", {
          method: "POST",
          token: tokenRef.current,
          body,
          signal,
          uploadProgress,
          timeout: 60000,
        }),
      onChange: setOutboxJobs,
      onError: () =>
        notify.warning(
          "Whisper couldn’t access pending messages. It will retry.",
          { toastId: "outbox-storage" },
        ),
      onConfirmed: (job, message, binary) => {
        const { kind, targetId } = job.command;
        if (kind === "hide" || kind === "delete" || kind === "edit") {
          historyCacheRef.current.delete(job.room);
          historyVersionRef.current[job.room] =
            (historyVersionRef.current[job.room] || 0) + 1;
          historyGenerationRef.current++;
          setHistoryRevision((revision) => revision + 1);
          if (chatSyncRef.current?.ready && kind === "edit")
            chatSyncRef.current.wake();
          else {
            if (roomRef.current === job.room) retryHistoryRef.current();
            if (chatSyncRef.current?.ready) chatSyncRef.current.wake();
            else loadRoomsRef.current();
          }
        }
        if (roomRef.current === job.room) {
          if (message) {
            receivedMessagesRef.current.versions[String(message._id)] =
              ++receivedMessagesRef.current.sequence;
            setMessages((previous) =>
              newerCursorRef.current &&
              !previous.some((row) => String(row._id) === String(message._id))
                ? previous
                : applyCanonicalMessage(previous, message),
            );
          } else if (kind === "hide") {
            setMessages((previous) =>
              previous.map((row) =>
                String(row._id) === targetId
                  ? deletedPlaceholder(row, account)
                  : String(row.replyTo?.id) === targetId
                    ? {
                        ...row,
                        replyTo: {
                          ...row.replyTo,
                          user: "",
                          text: "Message deleted",
                        },
                      }
                    : row,
              ),
            );
          }
        }
        if (job.display?.sourceFileId && (kind === "hide" || kind === "delete"))
          removeCachedAttachment(account, job.display.sourceFileId).catch(
            () => {},
          );
        if (!message || ["edit", "delete"].includes(kind)) return;
        setRooms((previous) =>
          previous.map((room) =>
            room.name === job.room && room.historyCleared
              ? { ...room, historyCleared: false }
              : room,
          ),
        );
        if (message.attachment?.id || message.voice?.id) {
          storageCacheRef.current.files = null;
          storageCacheRef.current.revision++;
          const mediaId = message.attachment?.id || message.voice?.id;
          if (binary)
            void cacheSentMedia(account, mediaId, binary, job.command).catch(
              () => {},
            );
        }
        setRoomPreviews((previous) => {
          if (
            new Date(previous[job.room]?.timestamp || 0) >
            new Date(message.timestamp)
          )
            return previous;
          return {
            ...previous,
            [job.room]: {
              text: message.text,
              voice: Boolean(message.voice?.id),
              sender: message.user,
              senderId: message.userId,
              _id: message._id,
              deliveredTo: message.deliveredTo,
              readBy: message.readBy,
              system: message.system,
              deleted: message.deleted,
              timestamp: message.timestamp,
              attachment: message.attachment && {
                name: message.attachment.name,
                image: message.attachment.mimeType?.startsWith("image/"),
              },
            },
          };
        });
      },
    });
    outboxRef.current = outbox;
    const wake = () => outbox.wake();
    wake();
    window.addEventListener("online", wake);
    window.addEventListener("focus", wake);
    document.addEventListener("visibilitychange", wake);
    socket.on("connect", wake);
    return () => {
      outbox.stop();
      if (outboxRef.current === outbox) outboxRef.current = null;
      window.removeEventListener("online", wake);
      window.removeEventListener("focus", wake);
      document.removeEventListener("visibilitychange", wake);
      socket.off("connect", wake);
    };
  }, [user?.id]);

  roomRef.current = currentRoom;
  tokenRef.current = token;
  privateRoomPageRef.current = privateRoomPage;
  showProfileRef.current =
    showProfile || accountOpen || Boolean(viewProfileId) || homeSearchOpen;
  roomsRef.current = rooms;
  profilesRef.current = profiles;

  const getRoomDetails = useCallback(
    async function getDetails(name, force = false) {
      if (force) {
        roomDetailsCacheRef.current.delete(name);
        roomDetailsVersionsRef.current.set(
          name,
          (roomDetailsVersionsRef.current.get(name) || 0) + 1,
        );
      }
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
          if (!mountedRef.current) throw new Error("This session has ended.");
          if ((roomDetailsVersionsRef.current.get(name) || 0) !== version)
            return getDetails(name);
          roomDetailsCacheRef.current.set(name, data.room);
          if (roomDetailsCacheRef.current.size > 32)
            roomDetailsCacheRef.current.delete(
              roomDetailsCacheRef.current.keys().next().value,
            );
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

  const loadRequests = useCallback(async (background) => {
    const token = tokenRef.current;
    if (!token) return;
    if (!navigator.onLine) return;
    const sequence = ++requestsSequenceRef.current;
    if (background !== true || !requestsFetchedRef.current)
      setRequestsLoading(true);
    try {
      const data = await apiRead(
        "/api/rooms/requests",
        token,
        historyGenerationRef.current,
      );
      if (sequence === requestsSequenceRef.current) {
        requestsFetchedRef.current = true;
        setMessageRequests(data.requests || []);
        setRequestsError("");
      }
    } catch (error) {
      if (sequence === requestsSequenceRef.current)
        setRequestsError(error.message || "Couldn't load requests.");
    } finally {
      if (sequence === requestsSequenceRef.current) setRequestsLoading(false);
    }
  }, []);
  loadRequestsRef.current = loadRequests;

  const refreshOpenHistory = useCallback((room) => {
    if (roomRef.current === room) retryHistoryRef.current();
  }, []);
  const subscribeToRoom = useCallback((room) => {
    if (!socket.connected) return;
    socket.timeout(4000).emit("joinRoom", room, (error, reply) => {
      if ((error || !reply?.ok) && roomRef.current === room)
        chatSyncRef.current?.wake();
    });
  }, []);
  const applySharedHistoryDeleted = useCallback(
    (room) => {
      if (!room) return;
      storageCacheRef.current.files = null;
      storageCacheRef.current.revision++;
      historyCacheRef.current.delete(room);
      removeLocalHistory(room);
      historyGenerationRef.current++;
      setHistoryRevision((revision) => revision + 1);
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
    [refreshOpenHistory, removeLocalHistory],
  );

  const markCurrentRoomRead = useCallback(() => {
    const room = roomRef.current;

    if (
      !room ||
      !socket.connected ||
      newerCursorRef.current ||
      document.hidden ||
      loadingMessages ||
      historyLoadError ||
      privateRoomPageRef.current ||
      showProfileRef.current
    ) {
      return;
    }

    let visibleLast;
    for (let index = timelineRef.current.length - 1; index >= 0; index--) {
      const row = timelineRef.current[index];
      if (row.room === room && !row.pendingState && !row.deleted) {
        visibleLast = row;
        break;
      }
    }
    if (!visibleLast?._id) return;
    const marker = JSON.stringify([socket.id, room, visibleLast._id]);
    if (lastReadRef.current !== marker) {
      lastReadRef.current = marker;
      socket
        .timeout(6000)
        .emit(
          "markRead",
          { room, messageId: String(visibleLast._id) },
          (error, reply) => {
            if ((error || !reply?.ok) && lastReadRef.current === marker)
              lastReadRef.current = "";
            if (reply?.ok)
              void clearChatNotification(room, user?.id, reply.through);
          },
        );
    }

    setNotifications((previous) =>
      previous.some((item) => item.room === room)
        ? previous.filter((item) => item.room !== room)
        : previous,
    );

    if (!chatSyncRef.current?.ready)
      setRooms((previous) =>
        previous.some((item) => item.name === room && item.unreadCount)
          ? previous.map((item) =>
              item.name === room ? { ...item, unreadCount: 0 } : item,
            )
          : previous,
      );
  }, [loadingMessages, historyLoadError, user?.id]);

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
    const pushNotification = (notice) => {
      if (!notice?.room) return;

      if (notice.userId && String(notice.userId) === String(user?.id)) return;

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

      if (chatVisible) return;

      const room = roomsRef.current.find((item) => item.name === notice.room);
      const isAndroidApp = Capacitor.getPlatform() === "android";
      const directNotice = room ? room.isDirect : notice.kind !== "room";
      const muted =
        !ordinaryChat(chatAccess.current.locked, notice.room) ||
        mutedRoomsRef.current.has(notice.room) ||
        preferencesRef.current?.enabled === false ||
        (directNotice
          ? preferencesRef.current?.direct === false
          : preferencesRef.current?.rooms === false);
      const title = chatTitle({
        displayName:
          room?.displayName ||
          (directNotice ? notice.senderName || notice.title : notice.roomTitle),
        peerUsername: room?.peerUsername,
        isPrivate: !directNotice,
      });
      const body = messageLabel(notice) || notice.text || "Sent you a message";
      const hidePreview = preferencesRef.current?.previews === false;
      const hideSender = preferencesRef.current?.sender === false;
      const text = hidePreview
        ? "New message"
        : !hideSender && notice.senderName && !directNotice
          ? `${notice.senderName}: ${body}`
          : body;

      if (!muted)
        setNotifications((previous) => {
          const existing = previous.find((item) => item.room === notice.room);

          return [
            {
              id: notice.room,
              room: notice.room,
              title: hideSender ? "Whisper" : title,
              text,
              count: (existing?.count || 0) + 1,
              at: Date.now(),
            },
            ...previous.filter((item) => item.room !== notice.room),
          ].slice(0, 20);
        });

      if (!inThisRoom && !chatSyncRef.current?.ready) {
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

      notify.message(
        `${hideSender ? "Whisper" : title}: ${text}`.slice(0, 140),
        {
          toastId: `message-${notice.room}`,
          action: {
            label: "Open",
            onClick: () => enterRoomRef.current(notice.room),
          },
        },
      );

      if (
        !isAndroidApp &&
        document.hidden &&
        typeof Notification !== "undefined" &&
        Notification.permission === "granted"
      ) {
        try {
          const system = new Notification(hideSender ? "Whisper" : title, {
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
          /* empty */
        }
      }
    };

    const onMessage = (message) => {
      if (String(message?.userId) !== String(user?.id))
        arrivalHandler.current?.(message?.room, message?._id);
      if (message?.attachment?.id || message?.voice?.id) {
        storageCacheRef.current.files = null;
        storageCacheRef.current.revision++;
      }
      if (message?.room) historyCacheRef.current.delete(message.room);
      if (!message?._id) return;
      if (message.room)
        void writeLocal((store) => store.saveMessages(message.room, [message]));

      if (message.room === roomRef.current) {
        receivedMessagesRef.current.sequence++;
        receivedMessagesRef.current.versions[String(message._id)] =
          receivedMessagesRef.current.sequence;
        setMessages((previous) =>
          newerCursorRef.current &&
          !previous.some((row) => String(row._id) === String(message._id))
            ? previous
            : applyCanonicalMessage(previous, message),
        );

        if (String(message.userId) !== String(user?.id)) {
          socket.emit("messageReceived", { messageId: message._id });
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
            _id: message._id,
            deliveredTo: message.deliveredTo,
            readBy: message.readBy,
            system: message.system,
            deleted: message.deleted,
            timestamp: message.timestamp || new Date().toISOString(),
          },
        };
      });

      setRooms((previous) =>
        previous.map((room) =>
          room.name === message.room && room.historyCleared
            ? { ...room, historyCleared: false }
            : room,
        ),
      );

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
      if (message?.room)
        void writeLocal((store) => store.saveMessages(message.room, [message]));
      if (message?.room === roomRef.current)
        receivedMessagesRef.current.versions[String(message._id)] =
          ++receivedMessagesRef.current.sequence;
      setMessages((previous) =>
        previous.map((item) =>
          item._id === message._id
            ? mergeCanonicalMessage(item, message)
            : item,
        ),
      );
    };

    const onMessageDeleted = (message) => {
      storageCacheRef.current.files = null;
      storageCacheRef.current.revision++;
      if (message?.room) historyCacheRef.current.delete(message.room);
      if (message?.room) {
        removeLocalHistory(message.room);
        void writeLocal((store) => store.saveMessages(message.room, [message]));
      }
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
      setHistoryRevision((revision) => revision + 1);
      setRoomPreviews((previous) => {
        const next = { ...previous };
        delete next[message.room];
        return next;
      });
      loadRoomsRef.current();
    };

    const applyReceipt = (room, messageId, field, recipient) => {
      if (!messageId || !recipient) return;
      const scope = room || roomRef.current;
      if (scope)
        setRoomPreviews((previous) => {
          const item = previous[scope];
          if (!item?._id || String(item._id) !== String(messageId))
            return previous;
          const ids = (item[field] || []).map(String);
          if (ids.includes(String(recipient))) return previous;
          return {
            ...previous,
            [scope]: { ...item, [field]: [...ids, String(recipient)] },
          };
        });
      if (scope)
        void writeLocal((store) =>
          store.recordReceipt(scope, messageId, field, recipient),
        );
      if (scope === roomRef.current)
        receivedMessagesRef.current.versions[String(messageId)] =
          ++receivedMessagesRef.current.sequence;
      setMessages((previous) =>
        previous.map((item) =>
          String(item._id) === String(messageId)
            ? {
                ...item,
                [field]: [
                  ...new Set([
                    ...(item[field] || []).map(String),
                    String(recipient),
                  ]),
                ],
              }
            : item,
        ),
      );
    };
    const onMessageRead = ({ room, messageId, readerId }) =>
      applyReceipt(room, messageId, "readBy", readerId);
    const onMessageDelivered = ({ room, messageId, recipientId }) =>
      applyReceipt(room, messageId, "deliveredTo", recipientId);

    const onIncomingNotice = (notice) => {
      if (String(notice?.userId) !== String(user?.id))
        arrivalHandler.current?.(notice?.room, notice?.id);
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
    incomingNoticeHandlerRef.current = onIncomingNotice;

    const onReadNotification = ({ room, through }) =>
      void clearChatNotification(room, user?.id, through);
    const onRoomRead = ({ room, refresh, through }) => {
      if (through) onReadNotification({ room, through });
      if (refresh) {
        loadRoomsRef.current();
        return;
      }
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
      void writeLocal(async (store) => {
        await store.clearHistories();
        await store.removeProfile(userId);
      });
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
      if (room && !removedNames.has(room)) refreshOpenHistory(room);
    };
    const onHistoryDeleted = ({ room }) => applySharedHistoryDeleted(room);
    const onMessageHidden = ({ messageId, room }) => {
      storageCacheRef.current.files = null;
      storageCacheRef.current.revision++;
      historyCacheRef.current.delete(room);
      removeLocalHistory(room);
      historyVersionRef.current[room] =
        (historyVersionRef.current[room] || 0) + 1;
      historyGenerationRef.current++;
      setHistoryRevision((revision) => revision + 1);
      if (roomRef.current === room) {
        setMessages((previous) =>
          previous.map((message) =>
            String(message._id) === messageId
              ? deletedPlaceholder(message, user?.id, user?.username)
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
        removeLocalHistory(room);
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
      if (deleted || cleared) loadRoomsRef.current();
    };
    const onMessageRequestsUpdated = () => {
      historyGenerationRef.current++;
      loadRequestsRef.current(true);
      loadRoomsRef.current(true);
    };
    const onRoomPermissionsUpdated = ({ room } = {}) => {
      if (room) historyCacheRef.current.delete(room);
      if (room) {
        roomDetailsCacheRef.current.delete(room);
        roomDetailsVersionsRef.current.set(
          room,
          (roomDetailsVersionsRef.current.get(room) || 0) + 1,
        );
        setHistoryRevision((revision) => revision + 1);
      }
      loadRoomsRef.current();
    };
    const onDirectBlockUpdated = () => loadRoomsRef.current();
    const onRoomRemoved = ({ room }) => {
      storageCacheRef.current.files = null;
      storageCacheRef.current.revision++;
      historyCacheRef.current.delete(room);
      removeLocalHistory(room);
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
      removeLocalHistory(room);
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
      setPresence((previous) =>
        previous[userId] === online
          ? previous
          : { ...previous, [userId]: online },
      );
      if (!online) {
        setLastSeen((previous) =>
          previous[userId] === seenAt
            ? previous
            : { ...previous, [userId]: seenAt },
        );
      }
    };

    const orSync =
      (legacy, notice) =>
      (...args) => {
        const sync = chatSyncRef.current;
        if (!sync?.ready) legacy(...args);
        else {
          notice?.(...args);
          sync.wake();
        }
      };
    const listeners = [
      [
        "message",
        orSync(onMessage, (message) => {
          if (!message?._id) return;
          if (String(message.userId) !== String(user?.id))
            arrivalHandler.current?.(message.room, message._id);
          pushNotification({
            id: message._id,
            room: message.room,
            userId: message.userId,
            senderName: message.user,
            text:
              message.text ||
              (message.voice
                ? "🎤 Voice message"
                : message.attachment
                  ? "📎 Attachment"
                  : ""),
          });
        }),
      ],
      ["messageUpdated", orSync(onMessageUpdated)],
      ["messageDeleted", orSync(onMessageDeleted)],
      ["messageRead", orSync(onMessageRead)],
      ["messageDelivered", orSync(onMessageDelivered)],
      ["roomRead", orSync(onRoomRead, onReadNotification)],
      ["profileUpdated", orSync(onProfileUpdated)],
      ["accountSettingsUpdated", (account) => onProfileChange?.(account)],
      [
        "privacyUpdated",
        ({ id }) => {
          if (!id || String(id) === String(user?.id)) return;
          const version = (profileVersionsRef.current.get(id) || 0) + 1;
          profileVersionsRef.current.set(id, version);
          setPresence((previous) => ({ ...previous, [id]: false }));
          setLastSeen((previous) => {
            if (!Object.hasOwn(previous, id)) return previous;
            const next = { ...previous };
            delete next[id];
            return next;
          });
          setRooms((previous) =>
            previous.map((room) =>
              String(room.peerId) === id
                ? { ...room, peerLastSeen: null, peerAvatar: "" }
                : room,
            ),
          );
          setProfiles((previous) =>
            previous[id]
              ? { ...previous, [id]: { ...previous[id], avatar: "", bio: "" } }
              : previous,
          );
          const sync = chatSyncRef.current;
          if (sync?.ready) sync.wake();
          else loadRoomsRef.current();
          socket.timeout(6000).emit("getPresence", [id], (error, status) => {
            if (
              !error &&
              status &&
              profileVersionsRef.current.get(id) === version
            )
              setPresence((previous) => ({ ...previous, [id]: status[id] }));
          });
        },
      ],
      ["accountDeleted", orSync(onAccountDeleted)],
      ["historyDeleted", orSync(onHistoryDeleted)],
      ["messageHidden", orSync(onMessageHidden)],
      ["messageRequestsUpdated", orSync(onMessageRequestsUpdated)],
      ["roomPermissionsUpdated", orSync(onRoomPermissionsUpdated)],
      ["directBlockUpdated", orSync(onDirectBlockUpdated)],
      [
        "roomRemoved",
        orSync(onRoomRemoved, () =>
          notify.info(
            "You were removed. Rejoin with the group ID and password.",
            { title: "Removed from group" },
          ),
        ),
      ],
      ["roomLeft", orSync(onRoomLeft)],
      ["chatPreferencesUpdated", orSync(onChatPreferencesUpdated)],
      ["directNotification", onIncomingNotice],
      ["roomNotification", onIncomingNotice],
      ["userPresence", onPresence],
      ["syncAvailable", () => chatSyncRef.current?.wake()],
    ];
    for (const [event, handler] of listeners) socket.on(event, handler);
    return () => {
      for (const [event, handler] of listeners) socket.off(event, handler);
    };
  }, [
    chatAccess,
    user?.id,
    user?.username,
    onProfileChange,
    applySharedHistoryDeleted,
    refreshOpenHistory,
    removeLocalHistory,
    writeLocal,
  ]);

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
      if (chatSyncRef.current?.ready) {
        syncSocketRef.current = socket.id;
        socket.emit("chatSyncMode", true);
      }
      const refreshedOnOnline = Date.now() - onlineRefreshAtRef.current < 2000;
      chatSyncRef.current?.reconnect();
      if (
        syncFallbackRef.current &&
        !chatSyncRef.current?.ready &&
        !refreshedOnOnline &&
        connectedTokenRef.current
      ) {
        loadRoomsRef.current(true);
        loadRequestsRef.current(true);
      }
      connectedTokenRef.current = tokenRef.current;
      if (roomRef.current) {
        subscribeToRoom(roomRef.current);
        if (
          syncFallbackRef.current &&
          !chatSyncRef.current?.ready &&
          !refreshedOnOnline &&
          !newerCursorRef.current
        )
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
          socket.auth = { token: refreshed, chatSync: 1 };
          socket.connect();
        } catch (refreshError) {
          if (sessionIsInvalid(refreshError)) reportUnauthorized(failedToken);
          else authenticationFailures = 0;
        }
        return;
      }
    };

    const onAppError = ({ message } = {}) =>
      notify.error(message || "Something went wrong. Please try again.", {
        title: "Action failed",
        toastId: "socket-action-error",
      });

    const reconnect = () => {
      if (document.hidden) {
        if (Capacitor.getPlatform() === "android") socket.disconnect();
        return;
      }
      if (!navigator.onLine) return;
      chatSyncRef.current?.wake(0);
      if (!socket.connected) {
        authenticationFailures = 0;
        socket.connect();
      }
    };
    const onOnline = () => {
      onlineRefreshAtRef.current = Date.now();
      chatSyncRef.current?.reconnect();
      if (syncFallbackRef.current && !chatSyncRef.current?.ready) {
        loadRoomsRef.current(true);
        loadRequestsRef.current(true);
        if (roomRef.current && !newerCursorRef.current)
          refreshOpenHistory(roomRef.current);
      }
      reconnect();
    };
    const onOffline = () => {
      if (requireMls && Capacitor.getPlatform() === "android")
        socket.disconnect();
    };
    document.addEventListener("visibilitychange", reconnect);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    window.addEventListener("focus", reconnect);

    socket.on("connect", onConnect);
    socket.on("connect_error", onConnectError);
    socket.on("appError", onAppError);

    return () => {
      socket.off("connect", onConnect);
      socket.off("connect_error", onConnectError);
      socket.off("appError", onAppError);
      document.removeEventListener("visibilitychange", reconnect);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("focus", reconnect);
    };
  }, [refreshOpenHistory, subscribeToRoom]);

  useEffect(() => {
    const onSessionRevoked = () => reportUnauthorized(tokenRef.current);
    const stopSession = () => {
      socket.disconnect();
      chatSyncRef.current?.stop();
      outboxRef.current?.stop();
    };
    socket.on("sessionRevoked", onSessionRevoked);
    window.addEventListener("whisper:session-ended", stopSession);
    return () => {
      socket.off("sessionRevoked", onSessionRevoked);
      window.removeEventListener("whisper:session-ended", stopSession);
      socket.disconnect();
    };
  }, []);

  useEffect(() => {
    socket.auth = { token, chatSync: 1 };
    if (
      token &&
      !socket.connected &&
      navigator.onLine &&
      !(document.hidden && Capacitor.getPlatform() === "android")
    )
      socket.connect();
  }, [token]);

  const loadRooms = useCallback(function load(background) {
    const token = tokenRef.current;
    clearTimeout(roomsRetryTimerRef.current);
    if (!navigator.onLine) {
      setRoomsLoadError(
        roomsRef.current.length ? "" : "You’re offline. Connect to load chats.",
      );
      return Promise.resolve();
    }
    const requestSequence = ++roomsLoadSequenceRef.current;
    const generation = historyGenerationRef.current;
    const startingPreviews = previewsRef.current;
    return (
      background === true
        ? apiRead("/api/rooms", token, generation)
        : apiFetch("/api/rooms", { token })
    )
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
          roomsFetchedRef.current = true;
          setRooms(merged);
          setRoomPreviews((previous) =>
            Object.fromEntries(
              merged.flatMap((room) => {
                const preview =
                  previous[room.name] !== startingPreviews[room.name]
                    ? previous[room.name]
                    : room.preview;
                return preview ? [[room.name, preview]] : [];
              }),
            ),
          );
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
            (4500 + Math.random() * 1000) *
              2 ** Math.min(roomsRetryCountRef.current++, 3),
          );
          roomsRetryTimerRef.current = setTimeout(() => load(true), delay);
        }
      });
  }, []);

  loadRoomsRef.current = loadRooms;

  useEffect(() => {
    const sequenceRef = roomsLoadSequenceRef;
    const retryTimerRef = roomsRetryTimerRef;
    if (!navigator.onLine) loadRooms(true);
    return () => {
      sequenceRef.current++;
      clearTimeout(retryTimerRef.current);
    };
  }, [loadRooms]);

  syncUiRef.current = {
    scope: (state) => {
      const room = roomRef.current || null;
      return {
        room,
        profiles: Object.keys(profilesRef.current)
          .filter((id) => /^[a-f0-9]{24}$/i.test(id))
          .slice(-2000),
        rooms:
          syncedRoomsRef.current.size <= 1000
            ? [...syncedRoomsRef.current.keys()]
            : null,
        activeGuard:
          room && Object.hasOwn(state.guards, room) ? state.guards[room] : null,
      };
    },
    async commit(store, state, page, signal) {
      const incoming = new Map(page.rooms.map((room) => [room.name, room]));
      const revokedNames = new Set(page.removedRooms || []);
      if (page.replaceRooms || page.reset || page.missingRoomIds?.length) {
        const { conversations } = await store.readInbox();
        const missingIds = new Set(page.missingRoomIds);
        for (const room of conversations) {
          if (
            ((page.replaceRooms || page.reset) && !incoming.has(room.name)) ||
            missingIds.has(room.syncId)
          )
            revokedNames.add(room.name);
        }
      }
      for (const room of incoming.keys()) revokedNames.delete(room);
      const revoked = new Set([
        ...revokedNames,
        ...page.rooms.filter((room) => room.kicked).map((room) => room.name),
      ]);
      const stale = new Set(revoked);
      if (page.guards && !page.reset) {
        for (const room of new Set([
          ...Object.keys(state.guards),
          ...Object.keys(page.guards),
        ])) {
          if (state.guards[room] !== page.guards[room]) stale.add(room);
        }
      }
      if (signal.aborted) return false;
      page.revoked = revoked;
      page.revokedNames = revokedNames;
      page.stale = stale;
      const media = await store.invalidatedAttachments(
        stale,
        page.messages || [],
      );
      if (signal.aborted) return false;
      const applied = await store.applyChatSync(state, page, stale);
      if (applied && !signal.aborted) {
        for (const id of media)
          void removeCachedAttachment(user.id, id).catch(() => {});
      }
      return applied;
    },
    publish(page) {
      syncFallbackRef.current = false;
      if (socket.connected && syncSocketRef.current !== socket.id) {
        syncSocketRef.current = socket.id;
        socket.emit("chatSyncMode", true);
      }
      const replaceRooms = page.reset || page.replaceRooms;
      const openRoom = roomRef.current;
      const revoked = page.revoked || new Set();
      const stale = page.stale || revoked;
      const dropped = revoked.has(openRoom);
      const invalidateHistory = page.reset || stale.has(openRoom);
      if (replaceRooms || page.rooms.length || page.revokedNames?.size) {
        roomsFetchedRef.current = true;
        roomsLoadSequenceRef.current++;
        clearTimeout(roomsRetryTimerRef.current);
        roomsRetryCountRef.current = 0;
        setRoomsLoadError("");
        const patches = page.rooms.map((room) => {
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
        if (replaceRooms) {
          mutedRoomsRef.current.clear();
          syncedRoomsRef.current.clear();
        }
        for (const room of patches) {
          if (room.syncId) syncedRoomsRef.current.set(room.syncId, room.name);
          if (room.muted) mutedRoomsRef.current.add(room.name);
          else mutedRoomsRef.current.delete(room.name);
        }
        for (const room of revoked) mutedRoomsRef.current.delete(room);
        if (page.revokedNames?.size) {
          for (const [id, name] of syncedRoomsRef.current)
            if (page.revokedNames.has(name)) syncedRoomsRef.current.delete(id);
        }
        setRooms((previous) => {
          if (replaceRooms) return patches;
          const next = new Map(previous.map((room) => [room.name, room]));
          for (const name of page.revokedNames || []) next.delete(name);
          for (const room of patches) next.set(room.name, room);
          return [...next.values()];
        });
        setRoomPreviews((previous) => {
          const next = replaceRooms ? {} : { ...previous };
          for (const name of page.revokedNames || []) delete next[name];
          for (const room of patches) {
            if (room.preview) next[room.name] = room.preview;
            else delete next[room.name];
          }
          return next;
        });
      }
      if (page.requests) {
        requestsFetchedRef.current = true;
        requestsSequenceRef.current++;
        setMessageRequests(page.requests);
        setRequestsLoading(false);
        setRequestsError("");
      }
      if (page.reset) {
        for (const id of requestedProfiles.current) {
          profileVersionsRef.current.set(
            id,
            (profileVersionsRef.current.get(id) || 0) + 1,
          );
        }
        requestedProfiles.current.clear();
      }
      if (page.reset || page.profiles.length || page.removedProfiles.length) {
        for (const profile of page.profiles)
          requestedProfiles.current.add(String(profile.id));
        for (const id of page.removedProfiles) {
          requestedProfiles.current.add(String(id));
          setViewProfileId((previous) =>
            String(previous) === String(id) ? null : previous,
          );
        }
        for (const id of [
          ...page.profiles.map((profile) => String(profile.id)),
          ...page.removedProfiles,
        ]) {
          profileVersionsRef.current.set(
            id,
            (profileVersionsRef.current.get(id) || 0) + 1,
          );
        }
        setProfiles((previous) => {
          const next = page.reset ? {} : { ...previous };
          for (const profile of page.profiles)
            next[String(profile.id)] = profile;
          for (const id of page.removedProfiles) delete next[String(id)];
          return next;
        });
      }
      if (page.self) onProfileChange?.(page.self);
      const metadata = new Set([...(page.changedRoomNames || []), ...revoked]);
      if (page.reset)
        for (const name of roomDetailsCacheRef.current.keys())
          metadata.add(name);
      for (const name of metadata) {
        roomDetailsCacheRef.current.delete(name);
        roomDetailsVersionsRef.current.set(
          name,
          (roomDetailsVersionsRef.current.get(name) || 0) + 1,
        );
      }
      if (
        metadata.has(privateRoomPageRef.current) ||
        metadata.has(groupMember?.room)
      ) {
        setHistoryRevision((revision) => revision + 1);
      }
      const changes = page.messages || [];
      if (
        (homeSearchOpen || chatSearch.trim()) &&
        changes.some(({ message }) => message.deleted || message.edited)
      ) {
        setHistoryRevision((revision) => revision + 1);
      }
      for (const { message } of changes)
        historyCacheRef.current.delete(message.room);
      for (const name of stale) {
        recentHeadsRef.current.delete(name);
        historyCacheRef.current.delete(name);
        historyVersionRef.current[name] =
          (historyVersionRef.current[name] || 0) + 1;
      }
      if (
        invalidateHistory ||
        stale.size ||
        changes.some(
          ({ message }) =>
            message.deleted || message.attachment?.id || message.voice?.id,
        )
      ) {
        storageCacheRef.current.files = null;
        storageCacheRef.current.revision++;
      }
      if (page.reset) {
        historyCacheRef.current.clear();
        recentHeadsRef.current.clear();
      }
      if (invalidateHistory || dropped) {
        historyGenerationRef.current++;
        historyLoadSequenceRef.current++;
        clearTimeout(historyRetryTimerRef.current);
        pageRequestRef.current = null;
        setLoadingPage(false);
        pagedHistoryRef.current = false;
        setHistoryRevision((version) => version + 1);
        setPageError("");
        setEditingMessage(null);
        setReplyingTo(null);
        const head =
          !dropped && page.head?.room === openRoom ? page.head : null;
        setMessages(head?.messages || []);
        setOlderCursor(head?.nextCursor ?? null);
        setNewerCursor(null);
        setLoadingMessages(Boolean(openRoom && !dropped && !head));
        setHistoryLoadError("");
        if (dropped) {
          socket.emit("leaveRoom", openRoom);
          setCurrentRoom("");
          setPrivateRoomPage("");
          setViewProfileId(null);
          setGroupMember(null);
        } else if (openRoom && !head) {
          refreshOpenHistory(openRoom);
        }
      }
      if (!openRoom || dropped) return;
      const inRoom = changes.filter(({ message }) => message.room === openRoom);
      for (const { message } of inRoom) {
        receivedMessagesRef.current.versions[String(message._id)] =
          ++receivedMessagesRef.current.sequence;
      }
      if (inRoom.length || page.head?.room === openRoom) {
        const canAppend = !newerCursorRef.current || invalidateHistory;
        if (inRoom.length)
          setMessages((previous) =>
            applyMessageDelta(previous, inRoom, canAppend),
          );
        const direct =
          page.rooms.find((room) => room.name === openRoom)?.isDirect ||
          roomsRef.current.find((room) => room.name === openRoom)?.isDirect;
        const newRows = [
          ...inRoom
            .filter(({ append }) => append)
            .map(({ message }) => message),
          ...(page.head?.messages || []),
        ].filter(
          (message) =>
            !message.system &&
            !message.deleted &&
            message.userId &&
            String(message.userId) !== String(user.id),
        );
        const undelivered = [
          ...new Set(
            newRows
              .filter(
                (message) =>
                  !(message.deliveredTo || []).some(
                    (id) => String(id) === String(user.id),
                  ),
              )
              .map((message) => String(message._id)),
          ),
        ];
        if (direct && socket.connected) {
          for (let offset = 0; offset < undelivered.length; offset += 50) {
            socket.emit("messageReceived", {
              room: openRoom,
              messageIds: undelivered.slice(offset, offset + 50),
            });
          }
        }
      }
    },
    async reconcile(store, signal) {
      const room = roomRef.current;
      const [inbox, timeline] = await Promise.all([
        store.readInbox(),
        room
          ? store.readSyncedTimeline(
              room,
              timelineRef.current.map((message) => String(message._id)),
            )
          : null,
      ]);
      if (signal.aborted) return;
      const present = new Set(
        inbox.conversations.filter((row) => !row.kicked).map((row) => row.name),
      );
      const presentProfiles = new Set(
        inbox.profiles.map((row) => String(row.id)),
      );
      syncUiRef.current.publish({
        replaceRooms: true,
        rooms: inbox.conversations,
        requests: inbox.requests,
        profiles: inbox.profiles,
        removedProfiles: Object.keys(profilesRef.current).filter(
          (id) => !presentProfiles.has(id),
        ),
        revoked: new Set(
          roomsRef.current
            .map((row) => row.name)
            .filter((name) => !present.has(name)),
        ),
      });
      if (room && present.has(room) && roomRef.current === room) {
        setMessages((previous) =>
          newerCursorRef.current
            ? timeline.existing.filter((row) =>
                previous.some(
                  (message) => String(message._id) === String(row._id),
                ),
              )
            : mergeHistory(timeline.existing, timeline.recent),
        );
      }
    },
  };

  useEffect(() => {
    if (!user?.id) return undefined;
    syncFallbackRef.current = false;
    const sync = createChatSync({
      storage: () => localDbRef.current,
      visibleCursor: () => restoredCursorRef.current,
      scope: (state) => syncUiRef.current.scope(state),
      request: (body, signal) =>
        apiFetch("/api/sync/chat", {
          method: "POST",
          token: tokenRef.current,
          body,
          signal,
        }),
      commit: (...args) => syncUiRef.current.commit(...args),
      publish: (page) => syncUiRef.current.publish(page),
      reconcile: (...args) => syncUiRef.current.reconcile(...args),
      fallback: () => {
        if (syncFallbackRef.current) return;
        syncFallbackRef.current = true;
        syncSocketRef.current = null;
        if (socket.connected) socket.emit("chatSyncMode", false);
        loadRoomsRef.current(true);
        loadRequestsRef.current(true);
        if (roomRef.current && !newerCursorRef.current)
          refreshOpenHistory(roomRef.current);
      },
      online: () =>
        navigator.onLine && !document.hidden && Boolean(tokenRef.current),
    });
    chatSyncRef.current = sync;
    sync.wake(0);
    return () => {
      sync.stop();
      if (chatSyncRef.current === sync) chatSyncRef.current = null;
    };
  }, [user?.id, refreshOpenHistory]);

  useEffect(() => {
    if (!token || isFirebaseToken(token) || !navigator.onLine) return;

    apiRead("/api/users/me", token)
      .then((data) => data?.user && onProfileChange?.(data.user))
      .catch(() => {});
  }, [token, onProfileChange]);

  useEffect(() => {
    if (localReady && !chatSyncRef.current?.ready)
      void writeLocal((store) => store.saveProfiles(Object.values(profiles)));
  }, [localReady, profiles, writeLocal]);

  useEffect(() => {
    if (localReady && !chatSyncRef.current?.ready)
      void writeLocal((store) => {
        if (chatSyncRef.current?.ready) return;
        return store.replaceConversations(
          rooms.map((room) => ({
            ...room,
            preview: roomPreviews[room.name] ?? null,
          })),
        );
      });
  }, [localReady, rooms, roomPreviews, writeLocal]);

  useEffect(() => {
    if (localReady && !chatSyncRef.current?.ready)
      void writeLocal((store) => store.replaceRequests(messageRequests));
  }, [localReady, messageRequests, writeLocal]);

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
        const versions = new Map(
          batch.map((id) => [id, profileVersionsRef.current.get(id)]),
        );
        apiFetch(`/api/users/profiles?ids=${batch.join(",")}`, { token })
          .then(({ profiles: list }) => {
            const current = list.filter(
              (item) =>
                versions.get(String(item.id)) ===
                profileVersionsRef.current.get(String(item.id)),
            );
            if (!current.length) return;
            void writeLocal((store) =>
              store.saveProfiles(
                current.filter(
                  (item) =>
                    versions.get(String(item.id)) ===
                    profileVersionsRef.current.get(String(item.id)),
                ),
              ),
            );
            setProfiles((previous) => ({
              ...previous,
              ...Object.fromEntries(
                current.map((item) => [String(item.id), item]),
              ),
            }));
          })
          .catch(() =>
            batch.forEach((id) => requestedProfiles.current.delete(id)),
          );
      }
    },
    [token, writeLocal],
  );

  useEffect(() => {
    ensureProfiles(messages.map((message) => message.userId));
  }, [messages, ensureProfiles]);

  useEffect(() => {
    renderedRoomRef.current = currentRoom;
    pagedHistoryRef.current = false;
    setOlderCursor(null);
    setNewerCursor(null);
    setLoadingPage(false);
    setPageError("");
    pageRequestRef.current = null;
    if (!currentRoom) {
      setMessages([]);
      setLoadingMessages(false);
      setHistoryLoadError("");
      return;
    }

    let cancelled = false;
    let receivedHistory = false;
    let inFlight;
    let retries = 0;
    const sequenceRef = historyLoadSequenceRef;
    const retryTimerRef = historyRetryTimerRef;
    const historyVersion = historyVersionRef.current[currentRoom] || 0;

    const cached = historyCacheRef.current.get(currentRoom);
    const cachedMessages =
      cached?.version === historyVersion ? cached.messages : null;
    const canUseCache = Array.isArray(cachedMessages);
    setLoadingMessages(!canUseCache);
    setHistoryLoadError("");
    if (localDbRef.current) {
      localDbRef.current
        .then((store) =>
          Promise.all([
            store.recentMessages(currentRoom, 41),
            store.readHistoryPage(currentRoom),
          ]),
        )
        .then(([recent, head]) => {
          if (
            cancelled ||
            receivedHistory ||
            roomRef.current !== currentRoom ||
            (historyVersionRef.current[currentRoom] || 0) !== historyVersion
          )
            return;
          const rows = head?.messages.length
            ? mergeHistory(
                head.messages,
                recent.filter(
                  (row) => compareHistory(row, head.messages[0]) >= 0,
                ),
              )
            : recent.slice(-40);
          setOlderCursor(
            head ? head.nextCursor : recent.length > 40 ? "local" : null,
          );
          if (!rows.length && !head && navigator.onLine) return;
          setMessages((previous) => {
            const confirmed = previous.filter((row) => !row.pendingState);
            return [
              ...mergeHistory(rows, confirmed),
              ...previous.filter((row) => row.pendingState),
            ];
          });
          setLoadingMessages(false);
          if (!navigator.onLine)
            setHistoryLoadError(
              rows.length || head
                ? ""
                : "You’re offline. No saved messages for this chat.",
            );
        })
        .catch(() => {});
    }

    const loadHistory = () => {
      clearTimeout(historyRetryTimerRef.current);
      if (!navigator.onLine) {
        setLoadingMessages(false);
        if (!timelineRef.current.some((row) => row.room === currentRoom))
          setHistoryLoadError("You’re offline. Connect to load messages.");
        return;
      }
      const generation = historyGenerationRef.current;
      const version = historyVersionRef.current[currentRoom] || 0;
      const requestKey = JSON.stringify([
        generation,
        version,
        tokenRef.current,
      ]);
      if (inFlight === requestKey) return;
      inFlight = requestKey;
      const requestSequence = ++historyLoadSequenceRef.current;
      const receivedSequence = receivedMessagesRef.current.sequence;
      loadMessageHistory(currentRoom, tokenRef.current, { limit: 40 }, [
        generation,
        version,
      ])
        .then(({ messages: data, nextCursor }) => {
          if (
            !cancelled &&
            requestSequence === historyLoadSequenceRef.current &&
            (historyVersionRef.current[currentRoom] || 0) === version &&
            historyGenerationRef.current === generation
          ) {
            receivedHistory = true;
            recentHeadsRef.current.set(currentRoom, {
              savedAt: Date.now(),
              generation,
              version,
            });
            retries = 0;
            setHistoryLoadError("");
            setPageError("");
            const keepOlder =
              nextCursor &&
              !newerCursorRef.current &&
              hasHistoryOverlap(timelineRef.current, data);
            if (
              !keepOlder ||
              (!pagedHistoryRef.current && !olderCursorRef.current) ||
              olderCursorRef.current === "local"
            )
              setOlderCursor(nextCursor);
            setNewerCursor(null);
            void writeLocal((store) => {
              if (
                cancelled ||
                (historyVersionRef.current[currentRoom] || 0) !== version ||
                historyGenerationRef.current !== generation
              )
                return;
              const changed = new Map(
                timelineRef.current
                  .filter(
                    (row) =>
                      !row.pendingState &&
                      (receivedMessagesRef.current.versions[String(row._id)] ||
                        0) > receivedSequence,
                  )
                  .map((row) => [String(row._id), row]),
              );
              return store.saveMessages(
                currentRoom,
                data.map((row) => changed.get(String(row._id)) || row),
                {
                  complete:
                    !nextCursor &&
                    receivedMessagesRef.current.sequence === receivedSequence,
                  checkpoint: { nextCursor, savedAt: Date.now() },
                },
              );
            });
            setMessages((previous) => {
              const serverIds = new Set(
                data.map((message) => String(message._id)),
              );
              const arrived = previous.filter(
                (message) =>
                  !serverIds.has(String(message._id)) &&
                  !message.pendingState &&
                  ((keepOlder &&
                    data.length &&
                    compareHistory(message, data[0]) < 0) ||
                    (receivedMessagesRef.current.versions[
                      String(message._id)
                    ] || 0) > receivedSequence),
              );
              const live = new Map(
                previous
                  .filter(
                    (message) =>
                      (receivedMessagesRef.current.versions[
                        String(message._id)
                      ] || 0) > receivedSequence,
                  )
                  .map((message) => [String(message._id), message]),
              );
              return mergeHistory(
                arrived,
                data.map((message) =>
                  mergeCanonicalMessage(live.get(String(message._id)), message),
                ),
              );
            });

            const direct = roomsRef.current.find(
              (room) => room.name === currentRoom,
            )?.isDirect;
            const undelivered = direct
              ? data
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
                  .map((message) => String(message._id))
              : [];
            if (undelivered.length)
              socket.emit("messageReceived", {
                room: currentRoom,
                messageIds: undelivered,
              });
          }
        })
        .catch((error) => {
          if (
            !cancelled &&
            requestSequence === historyLoadSequenceRef.current &&
            error.status !== 401
          ) {
            if ([403, 404, 410].includes(error.status)) {
              receivedHistory = true;
              historyCacheRef.current.delete(currentRoom);
              removeLocalHistory(currentRoom);
              setMessages([]);
              loadRoomsRef.current();
            }
            const cachedRows = timelineRef.current.some(
              (row) => row.room === currentRoom,
            );
            setHistoryLoadError(
              isRetryable(error) && cachedRows
                ? ""
                : isRetryable(error)
                  ? "Messages couldn't sync. Retrying…"
                  : error.message || "Couldn't load messages.",
            );
            if (isRetryable(error) && navigator.onLine) {
              const delay = Math.min(
                30000,
                (4500 + Math.random() * 1000) * 2 ** Math.min(retries++, 3),
              );
              historyRetryTimerRef.current = setTimeout(loadHistory, delay);
            }
          }
        })
        .finally(() => {
          if (inFlight === requestKey) inFlight = null;
          if (!cancelled && requestSequence === historyLoadSequenceRef.current)
            setLoadingMessages(false);
        });
    };
    retryHistoryRef.current = loadHistory;
    const recent = recentHeadsRef.current.get(currentRoom);
    if (
      !canUseCache ||
      !navigator.onLine ||
      !recent ||
      Date.now() - recent.savedAt >= 15000 ||
      recent.generation !== historyGenerationRef.current ||
      recent.version !== historyVersion
    )
      loadHistory();

    return () => {
      cancelled = true;
      sequenceRef.current++;
      clearTimeout(retryTimerRef.current);
      retryHistoryRef.current = () => {};
    };
  }, [currentRoom, user?.id, removeLocalHistory, writeLocal]);

  const loadHistoryPage = useCallback(
    async (params) => {
      if (!currentRoom || pageRequestRef.current) return;
      const request = {};
      const generation = historyGenerationRef.current;
      const version = historyVersionRef.current[currentRoom] || 0;
      const receivedSequence = receivedMessagesRef.current.sequence;
      pageRequestRef.current = request;
      setLoadingPage(true);
      setPageError("");
      const current = () =>
        roomRef.current === currentRoom &&
        renderedRoomRef.current === currentRoom &&
        pageRequestRef.current === request &&
        historyGenerationRef.current === generation &&
        (historyVersionRef.current[currentRoom] || 0) === version;
      try {
        let page;
        const first = timelineRef.current.find(
          (row) => row.room === currentRoom && !row.pendingState,
        );
        if (params.before) {
          const store = await localDbRef.current?.catch(() => null);
          if (params.before === "local") {
            page = first && (await store?.olderMessages(currentRoom, first));
            if (!page)
              throw new Error(
                "Older messages aren’t available on this device.",
              );
          } else if (store) {
            page = await store
              .readHistoryPage(currentRoom, params.before)
              .catch(() => null);
          }
        }
        if (!current()) return;
        if (!page) {
          if (!navigator.onLine)
            throw new Error("You’re offline. Connect to load more messages.");
          page = await loadMessageHistory(
            currentRoom,
            token,
            { limit: 40, ...params },
            [generation, version],
          );
          if (!current()) return;
          void writeLocal((repository) => {
            if (
              roomRef.current !== currentRoom ||
              historyGenerationRef.current !== generation ||
              (historyVersionRef.current[currentRoom] || 0) !== version
            )
              return;
            const live = new Map(
              timelineRef.current
                .filter(
                  (row) =>
                    (receivedMessagesRef.current.versions[String(row._id)] ||
                      0) > receivedSequence,
                )
                .map((row) => [String(row._id), row]),
            );
            return repository.saveMessages(
              currentRoom,
              page.messages.map((row) =>
                live.has(String(row._id))
                  ? mergeCanonicalMessage(row, live.get(String(row._id)))
                  : row,
              ),
              params.before
                ? {
                    before: params.before,
                    checkpoint: {
                      nextCursor: page.nextCursor,
                      savedAt: Date.now(),
                    },
                  }
                : {},
            );
          });
        }
        if (!current()) return;
        if (params.before) pagedHistoryRef.current = true;
        if (!params.after) setOlderCursor(page.nextCursor);
        if (!params.before) setNewerCursor(page.newerCursor);
        setMessages((previous) => {
          if (params.around) {
            const live = new Map(
              previous
                .filter(
                  (row) =>
                    (receivedMessagesRef.current.versions[String(row._id)] ||
                      0) > receivedSequence,
                )
                .map((row) => [String(row._id), row]),
            );
            return page.messages.map((row) =>
              live.has(String(row._id))
                ? mergeCanonicalMessage(row, live.get(String(row._id)))
                : row,
            );
          }
          const existing = new Set(
            previous.map((message) => String(message._id)),
          );
          const added = page.messages.filter(
            (message) => !existing.has(String(message._id)),
          );
          return params.before
            ? [...added, ...previous]
            : [...previous, ...added];
        });
      } catch (error) {
        if (current()) {
          setPageError(error.message);
          if (params.around) setSearchMessageTarget(null);
          if (error.status === 403) retryHistoryRef.current();
        }
      } finally {
        if (pageRequestRef.current === request) {
          pageRequestRef.current = null;
          setLoadingPage(false);
        }
      }
    },
    [currentRoom, token, writeLocal],
  );

  useEffect(() => {
    if (
      loadingMessages ||
      loadingPage ||
      historyLoadError ||
      !searchMessageTarget ||
      searchMessageTarget.room !== currentRoom ||
      messages.some((message) => String(message._id) === searchMessageTarget.id)
    )
      return;
    loadHistoryPage({ around: searchMessageTarget.id });
  }, [
    currentRoom,
    historyLoadError,
    loadingMessages,
    loadingPage,
    messages,
    searchMessageTarget,
    loadHistoryPage,
  ]);

  useEffect(() => {
    const term = chatSearch.trim();
    if (!currentRoom || !term) return;
    const controller = new AbortController();
    const { signal } = controller;
    searchRequestRef.current = controller;
    searchPagePendingRef.current = false;
    setSearchLoadingMore(false);
    setSearchPageError("");
    setChatMatches(null);
    setSavedMatches({
      room: currentRoom,
      term,
      revision: historyRevision,
      messages: [],
    });
    (async () => {
      for await (const rows of searchCachedMessages(
        await readSearchStorage(),
        [currentRoom],
        term,
        { signal, chat: true },
      )) {
        if (rows.length)
          setSavedMatches((previous) =>
            signal.aborted
              ? previous
              : {
                  room: currentRoom,
                  term,
                  revision: historyRevision,
                  messages: mergeHistory(previous?.messages || [], rows),
                },
          );
      }
    })().catch(() => {});
    const timer = setTimeout(() => {
      if (!navigator.onLine) return;
      loadMessageHistory(
        currentRoom,
        token,
        { limit: 40, q: term },
        historyRevision,
        signal,
      )
        .then((page) => {
          if (!signal.aborted)
            setChatMatches({
              ...page,
              room: currentRoom,
              term,
              revision: historyRevision,
            });
        })
        .catch(() => {});
    }, 250);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [chatSearch, currentRoom, historyRevision, token, readSearchStorage]);

  const searchTerm = chatSearch.trim();
  const searchPage =
    chatMatches?.room === currentRoom &&
    chatMatches.term === searchTerm &&
    chatMatches.revision === historyRevision
      ? chatMatches
      : null;
  const localMatches =
    savedMatches?.room === currentRoom &&
    savedMatches.term === searchTerm &&
    savedMatches.revision === historyRevision
      ? savedMatches.messages
      : null;
  const timelineRows = useMemo(() => {
    const combined = searchTerm
      ? mergeHistory(
          mergeHistory(localMatches || [], searchPage?.messages || []),
          messages,
        ).filter((message) => matchesMessage(message, searchTerm.toLowerCase()))
      : messages;
    return projectOutbox(combined, outboxJobs, currentRoom, user?.id);
  }, [
    searchTerm,
    localMatches,
    searchPage,
    messages,
    outboxJobs,
    currentRoom,
    user?.id,
  ]);
  const loadOlderMatches = async () => {
    const signal = searchRequestRef.current?.signal;
    if (
      !searchPage?.nextCursor ||
      !signal ||
      signal.aborted ||
      searchPagePendingRef.current
    )
      return;
    searchPagePendingRef.current = true;
    setSearchLoadingMore(true);
    setSearchPageError("");
    try {
      const page = await loadMessageHistory(
        currentRoom,
        token,
        { limit: 40, q: searchPage.term, before: searchPage.nextCursor },
        historyRevision,
        signal,
      );
      if (!signal.aborted)
        setChatMatches((previous) =>
          previous === searchPage
            ? {
                ...searchPage,
                messages: mergeHistory(page.messages, previous.messages),
                nextCursor: page.nextCursor,
              }
            : previous,
        );
    } catch (error) {
      if (!signal.aborted) setSearchPageError(error.message);
    } finally {
      if (!signal.aborted) {
        searchPagePendingRef.current = false;
        setSearchLoadingMore(false);
      }
    }
  };

  useEffect(() => {
    if (
      !currentRoom ||
      loadingMessages ||
      historyLoadError ||
      newerCursor ||
      !user?.id
    )
      return;
    const valid = messages
      .filter(
        (message) => message.room === currentRoom && !message.pendingState,
      )
      .slice(-40);
    const previous = historyCacheRef.current.get(currentRoom)?.messages;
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
    const updated = valid.filter((message) => !previous?.includes(message));
    if (updated.length && !chatSyncRef.current?.ready)
      void writeLocal((store) => {
        if (!chatSyncRef.current?.ready)
          return store.saveMessages(currentRoom, updated);
      });
  }, [
    currentRoom,
    messages,
    loadingMessages,
    historyLoadError,
    newerCursor,
    user?.id,
    writeLocal,
  ]);

  useEffect(() => {
    const active = rooms.find((room) => room.name === currentRoom);

    if (active && currentRoom && active.unreadCount > 0) {
      markCurrentRoomRead();
    }
  }, [currentRoom, rooms, markCurrentRoomRead]);

  const presencePeers = useMemo(
    () =>
      rooms
        .filter(
          (room) =>
            room.isDirect &&
            room.peerId &&
            !room.blockedByYou &&
            !room.blockedByPeer,
        )
        .map((room) => String(room.peerId))
        .sort()
        .slice(0, 1000)
        .join(","),
    [rooms],
  );

  useEffect(() => {
    let active = true;
    const requestPresence = () => {
      if (!presencePeers) {
        setPresence({});
        return;
      }
      socket
        .timeout(6000)
        .emit("getPresence", presencePeers.split(","), (error, status) => {
          if (active && !error && status) setPresence(status);
        });
    };
    if (socket.connected) requestPresence();
    const clearPresence = () => setPresence({});
    socket.on("connect", requestPresence);
    socket.on("disconnect", clearPresence);
    return () => {
      active = false;
      socket.off("connect", requestPresence);
      socket.off("disconnect", clearPresence);
    };
  }, [presencePeers]);

  const timelineEndId = messages.at(-1)?._id;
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
    timelineEndId,
    markCurrentRoomRead,
  ]);

  const enterRoom = useCallback(
    async (roomName, historyOnly = false) => {
      if (
        !roomName ||
        !chatAccess.current.locked ||
        /^(?:mls-fixture-|mls:)/i.test(roomName) ||
        /^(![\w-]{43}$|!.*:|matrix:)/i.test(roomName)
      )
        return;
      if (!chatAuthorized(chatAccess.current, roomName)) return;
      setSelectedHomeChatNames([]);
      historyOnlyRoom.current = historyOnly ? roomName : "";
      const encrypted =
        requireMls &&
        mls.directory?.rows.find((entry) => entry.source === roomName);
      if (
        !historyOnly &&
        encrypted &&
        ordinaryChat(chatAccess.current.locked, encrypted.name)
      ) {
        setHomeSearchOpen(false);
        setViewProfileId(null);
        setPrivateRoomPage("");
        setMlsEntry(encrypted);
        return;
      }
      setMlsEntry(null);
      if (roomRef.current === roomName) {
        setHomeSearchOpen(false);
        setShowProfile(false);
        setPrivateRoomPage("");
        return;
      }

      if (roomRef.current && roomRef.current !== roomName) {
        socket.emit("leaveRoom", roomRef.current);
      }

      subscribeToRoom(roomName);
      const cached = historyCacheRef.current.get(roomName);
      const cachedMessages =
        cached?.version === (historyVersionRef.current[roomName] || 0)
          ? cached.messages
          : null;
      const canUseCache = Array.isArray(cachedMessages);
      setMessages(cachedMessages?.slice(-40) || []);
      setLoadingMessages(!canUseCache);
      setEditingMessage(null);
      setReplyingTo(null);
      setHomeSearchOpen(false);
      setCurrentRoom(roomName);
      setShowProfile(false);
      setPrivateRoomPage("");
    },
    [subscribeToRoom, chatAccess, mls.directory],
  );

  enterRoomRef.current = enterRoom;
  useEffect(() => {
    if (
      !requireMls ||
      !currentRoom ||
      historyOnlyRoom.current === currentRoom ||
      mlsEntry
    )
      return;
    const directory = mls.directory;
    if (!directory) return;
    const entry = directory.rows.find((row) => row.source === currentRoom);
    if (!entry) {
      void directory.refresh();
      return;
    }
    if (
      !ordinaryChat(locks.locked, entry.source) ||
      !ordinaryChat(locks.locked, entry.name)
    )
      return;
    socket.emit("leaveRoom", currentRoom);
    setCurrentRoom("");
    setMessages([]);
    setMlsEntry(entry);
  }, [currentRoom, mls.directory, mlsEntry, locks.locked]);
  const lockListReady = Boolean(locks.locked);

  useEffect(() => {
    if (!token || !lockListReady) return undefined;
    return startPushNotifications(
      token,
      (room) => {
        setViewProfileId(null);
        setAccountOpen(false);
        setShowProfile(false);
        setPrivateRoomPage("");
        setHomeSearchOpen(false);
        setChatSearchOpen(false);
        setChatSearch("");
        if (requireMls) setPushTarget(room);
        else enterRoomRef.current(room);
      },
      user?.id,
      (notice) => {
        chatSyncRef.current?.wake();
        incomingNoticeHandlerRef.current(notice);
      },
    );
  }, [token, user?.id, lockListReady]);

  useEffect(() => {
    setForegroundNotificationAccount(user?.id);
    return () => setForegroundNotificationAccount("");
  }, [user?.id]);

  const nativePolicy = JSON.stringify({
    ...user?.notificationSettings,
    muted: Array.from(mutedRoomsRef.current),
  });
  useEffect(
    () => setChatNotificationPolicy(user?.id, JSON.parse(nativePolicy)),
    [nativePolicy, user?.id],
  );

  const joinRoom = (room, historyOnly = false) => {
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

    enterRoom(room.name, historyOnly === true);
  };

  const openPrivateRoom = (room) => {
    if (!room?.name || !locks.locked || locks.locked.has(room.name)) return;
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

  const handleAndroidBack = useCallback(() => {
    if (window.__whisperCloseEncryption) {
      window.__whisperCloseEncryption();
    } else if (window.__whisperCloseConfirmation) {
      window.__whisperCloseConfirmation();
    } else if (window.__whisperCloseMediaPreview) {
      window.__whisperCloseMediaPreview();
    } else if (window.__whisperCloseComposerPicker?.()) {
      return;
    } else if (window.__whisperCloseMessageDelete) {
      window.__whisperCloseMessageDelete();
    } else if (window.__whisperCloseImagePreview) {
      window.__whisperCloseImagePreview();
    } else if (window.__whisperCloseAvatarPicker) {
      window.__whisperCloseAvatarPicker();
    } else if (window.__whisperCloseMessageSelection) {
      window.__whisperCloseMessageSelection();
    } else if (window.__whisperClosePrivateMenu) {
      window.__whisperClosePrivateMenu();
    } else if (mlsEntry && !viewProfileId && !privateRoomPage && !groupMember) {
      navigateScreen("chat-back", () => setMlsEntry(null));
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
      } else navigateScreen("search-back", () => setHomeSearchOpen(false));
    } else if (groupMember) {
      setGroupMember(null);
    } else if (viewProfileId) {
      navigateScreen("back", () => setViewProfileId(null));
    } else if (showJoinPrivate) {
      setShowJoinPrivate(false);
    } else if (showCreate) {
      setShowCreate(false);
    } else if (showProfile) {
      navigateScreen("back", () => setShowProfile(false));
    } else if (accountOpen) {
      if (settingsSection) navigateScreen("back", () => setSettingsSection(""));
      else navigateScreen("back", () => setAccountOpen(false));
    } else if (privateRoomPage) {
      navigateScreen("back", () => setPrivateRoomPage(""));
    } else if (chatSearchOpen) {
      setChatSearchOpen(false);
      setChatSearch("");
    } else if (currentRoom) {
      socket.emit("leaveRoom", currentRoom);
      navigateScreen("chat-back", () => {
        setCurrentRoom("");
        setMessages([]);
        setPrivateRoomPage("");
      });
    }
  }, [
    mlsEntry,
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

  const createPrivateRoom = (roomName, isPrivate, password) => {
    apiFetch("/api/rooms/createRoom", {
      method: "POST",
      token,
      body: { roomName, isPrivate, password },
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

  const openNewChat = (name) => enterRoom(name);
  const joinPrivateRoomRequest = async (inviteId, password) => {
    const data = await apiFetch("/api/rooms/join-private", {
      method: "POST",
      token,
      body: { inviteId, password },
    });
    setShowJoinPrivate(false);
    loadRooms();
    void openNewChat(data.room.name);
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
          void openNewChat(data.room.name);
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

  const refreshChangedRooms = () => {
    if (chatSyncRef.current?.ready) chatSyncRef.current.wake();
    else loadRooms(true);
  };

  const respondToRequest = (request, action) =>
    requestActions.run(
      request.name,
      async () => {
        try {
          const data = await apiFetch(
            `/api/rooms/${encodeURIComponent(request.name)}/request/${action}`,
            { method: "POST", token },
          );
          if (!mountedRef.current) return;
          requestsSequenceRef.current++;
          setRequestsLoading(false);
          setMessageRequests((previous) =>
            previous.filter((item) => item.name !== request.name),
          );
          refreshChangedRooms();
          if (action === "accept") {
            // A directory read started before acceptance may still exclude this chat.
            if (requireMls) void mls.directory?.changed();
            setNotificationsOpen(false);
            setViewProfileId(null);
            setGroupMember(null);
            void openNewChat(data.room);
          }
        } catch (error) {
          notify.fail(error, "Couldn't update the message request.");
          if (error.status === 404 || error.status === 409) loadRequests(true);
        }
      },
      action,
    );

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
        removeLocalHistory(room.name);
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
        removeLocalHistory(room.name);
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

  const updateChatPreference = (room, key, value) => {
    if (!room?.name) return;
    const id = JSON.stringify([room.name, key]);
    let confirmed = Boolean(room[key]);
    const display = (next) => {
      if (key === "pinned") captureFilterRows();
      historyGenerationRef.current++;
      if (key === "muted") {
        if (next) mutedRoomsRef.current.add(room.name);
        else mutedRoomsRef.current.delete(room.name);
      }
      setRooms((previous) =>
        previous.map((item) =>
          item.name === room.name ? { ...item, [key]: next } : item,
        ),
      );
    };
    display(value);
    return chatPreferences.latest(
      id,
      value,
      async (desired) => {
        await apiFetch(
          "/api/rooms/" + encodeURIComponent(room.name) + "/preferences",
          {
            method: "PATCH",
            token: tokenRef.current,
            body: { [key]: desired },
          },
        );
        confirmed = desired;
        if (key === "muted" && desired)
          setNotifications((previous) =>
            previous.filter((item) => item.room !== room.name),
          );
      },
      (error) => {
        display(confirmed);
        notify.fail(error, "Couldn't save this chat setting.");
      },
    );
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

  const deleteHomeChat = async (room) => {
    if (
      !selectableChat(room) ||
      !ordinaryChat(chatAccess.current.locked, room.name)
    )
      throw new Error("Chat unavailable");
    const clearSource = async () => {
      const store = await localDbRef.current;
      if (await store?.hasPendingInRoom(room.name))
        throw Object.assign(
          new Error(
            "Send or retry pending messages before deleting this chat.",
          ),
          { code: "pending_messages" },
        );
      if (
        !mountedRef.current ||
        !ordinaryChat(chatAccess.current.locked, room.name)
      )
        throw new Error("Chat unavailable");
      await apiFetch(
        `/api/rooms/${encodeURIComponent(room.name)}/delete-for-me`,
        { method: "POST", token },
      );
    };
    const entry = mls.directory?.rows.find((item) => item.source === room.name);
    if (entry || room.encryptedRoom) {
      if (
        !matchesSource(room, entry) ||
        !canShowMls(entry) ||
        (room.encryptedRoom && room.encryptedRoom !== entry.name)
      )
        throw new Error("Chat changed");
      await mls.directory.runtime.room(entry.name).deleteForMe(clearSource);
    } else {
      if (
        requireMls &&
        (room.isPrivate || room.isDirect) &&
        !mls.directory?.authorized
      )
        throw new Error("Waiting for private chats");
      await clearSource();
    }
    if (!mountedRef.current) return;
    historyCacheRef.current.delete(room.name);
    removeLocalHistory(room.name);
    storageCacheRef.current.files = null;
    storageCacheRef.current.revision++;
    setHistoryRevision((value) => value + 1);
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
  };

  const clearHistory = async () => {
    const room = clearHistoryTarget;
    if (!room?.name || deletingChatForMe) return;
    setDeletingChatForMe(true);
    try {
      await deleteHomeChat(room);
      setClearHistoryTarget(null);
    } catch (error) {
      if (error.code === "pending_messages") notify.warning(error.message);
      else
        notify.fail(
          error,
          "Couldn't delete this chat. Check your connection and retry.",
        );
    } finally {
      setDeletingChatForMe(false);
    }
  };

  const beginHomeLongPress = (room, event) => {
    if (event.button !== 0) return;
    if (!selectableChat(room)) {
      homeLongPress.current.fired = false;
      return;
    }
    clearTimeout(homeLongPress.current.timer);
    homeLongPress.current.fired = false;
    homeLongPress.current.x = event.clientX;
    homeLongPress.current.y = event.clientY;
    homeLongPress.current.timer = setTimeout(() => {
      homeLongPress.current.fired = true;
      setSelectedHomeChatNames((previous) =>
        previous.includes(room.name) ? previous : [...previous, room.name],
      );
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
  homeRowActionsRef.current = {
    owner: user?.id,
    open(room) {
      if (homeLongPress.current.fired) {
        homeLongPress.current.fired = false;
        return;
      }
      if (
        protectedRoom(room) &&
        (!selectedHomeChatSet.size || !selectableChat(room))
      ) {
        const entry = mls.directory?.rows.find(
          (item) => item.name === (room.encryptedRoom || room.name),
        );
        if (MlsRoom && !selectedHomeChatSet.size && entry)
          navigateScreen("chat", () => setMlsEntry(entry));
        return;
      }
      if (!selectedHomeChatSet.size)
        return navigateScreen("chat", () => joinRoom(room));
      setSelectedHomeChatNames((previous) =>
        previous.includes(room.name)
          ? previous.filter((name) => name !== room.name)
          : [...previous, room.name],
      );
    },
    begin: beginHomeLongPress,
    move: moveHomeLongPress,
    end: endHomeLongPress,
    context(room, event) {
      event.preventDefault();
      endHomeLongPress();
      if (!selectableChat(room)) return;
      homeLongPress.current.fired = true;
      setSelectedHomeChatNames((previous) =>
        previous.includes(room.name) ? previous : [...previous, room.name],
      );
    },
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

  const requireConnection = () => {
    if (socket.connected) return true;

    notify.error("Please wait a moment and try again.", {
      title: "Not connected yet",
      icon: "offline",
      toastId: "not-connected",
    });

    return false;
  };

  const queueOperations = async (entries) => {
    if (requireMls) {
      notify.warning(
        "Legacy history is read only. Open the private chat to send.",
      );
      return false;
    }
    try {
      if (!outboxRef.current)
        throw new Error("Local message storage is still opening.");
      for (const { job } of entries) {
        if (!["edit", "delete", "hide"].includes(job.command.kind))
          arrivalHandler.current?.(job.room, job.display._id);
      }
      await outboxRef.current.enqueue(entries);
      return true;
    } catch (error) {
      notify.fail(error, "Whisper couldn't save the message on this device.");
      return false;
    }
  };

  const messageJob = (room, command, display = {}, id = newOperationId()) => ({
    job: {
      id,
      room,
      command,
      display: {
        ...display,
        _id: "pending-" + id,
        clientMessageId: id,
        room,
        user: username,
        userId: user.id,
        timestamp: new Date().toISOString(),
        readBy: [user.id],
        deliveredTo: [],
      },
    },
  });

  const sendImmediateMessage = (text, reply) => {
    const room = roomRef.current;
    const replyTo = reply && {
      id: reply._id,
      user: reply.user,
      text: reply.deleted
        ? "Message deleted"
        : reply.text ||
          reply.attachment?.name ||
          (reply.voice?.id ? "Voice message" : "Message"),
    };
    return queueOperations([
      messageJob(
        room,
        { kind: "text", text, replyToId: reply?._id },
        { text, replyTo },
      ),
    ]);
  };

  const sendMedia = (room, transfers) =>
    queueOperations(
      transfers.map(({ file, wireFile, command, id }) => ({
        ...messageJob(
          room,
          command,
          {
            text:
              command.text ||
              (command.kind === "voice" ? "Voice message" : file.name),
            mediaGroupId: command.mediaGroupId,
          },
          id,
        ),
        file: wireFile || file,
      })),
    );

  const editMessage = (message, text) =>
    queueOperations([
      messageJob(message.room, {
        kind: "edit",
        targetId: message._id,
        baseText: message.text || "",
        text,
      }),
    ]);

  const deleteMessage = async (messageId) => {
    const message = timelineRef.current.find(
      (row) => String(row._id) === String(messageId),
    );
    if (message)
      await queueOperations([
        messageJob(
          message.room,
          { kind: "delete", targetId: message._id },
          { sourceFileId: message.attachment?.id || message.voice?.id },
        ),
      ]);
  };

  const hideMessage = (message) =>
    queueOperations([
      messageJob(
        message.room,
        { kind: "hide", targetId: message._id },
        { sourceFileId: message.attachment?.id || message.voice?.id },
      ),
    ]);

  const forwardMessage = async (room) => {
    if (!forwardingMessage || forwardBusy) return;
    const sources = Array.isArray(forwardingMessage)
      ? forwardingMessage
      : [forwardingMessage];
    const destinations = Array.isArray(room) ? room : [room];
    if (!sources.length || !destinations.length) return;
    setForwardBusy(true);
    try {
      const queued = await queueOperations(
        destinations.flatMap((destination) =>
          sources.map((source) =>
            messageJob(
              destination.name,
              { kind: "forward", targetId: source._id },
              {
                forwarded: true,
                text:
                  source.text ||
                  source.attachment?.name ||
                  (source.voice?.id ? "Voice message" : "Forwarded message"),
              },
            ),
          ),
        ),
      );
      if (queued) setForwardingMessage(null);
    } finally {
      setForwardBusy(false);
    }
  };

  const reactToMessage = (messageId, emoji, action) => {
    if (requireMls) return;
    if (!requireConnection()) return;
    const target = timelineRows.find((row) => row._id === messageId);
    if (!target || target.deleted) return;
    const existing =
      reactions.pending.get(messageId)?.value ?? ownReaction(target, user.id);
    const desired = action === "remove" || existing === emoji ? "" : emoji;
    let confirmed = ownReaction(target, user.id);
    return reactions.latest(
      messageId,
      desired,
      async (value) => {
        if (value === confirmed) return;
        const reply = await socket.timeout(10000).emitWithAck("reactMessage", {
          messageId,
          emoji: value || confirmed,
          action: value ? "add" : "remove",
        });
        if (!reply?.ok)
          throw Error(reply?.error || "Couldn't update your reaction.");
        confirmed = value;
        setMessages((previous) =>
          previous.map((row) =>
            row._id === messageId && (row.__v ?? 0) < reply.version
              ? projectReaction(row, user.id, value)
              : row,
          ),
        );
      },
      (error) => notify.fail(error, "Couldn't update your reaction."),
    );
  };
  const toggleNotifications = () => {
    if (
      typeof Notification !== "undefined" &&
      Notification.permission === "default"
    ) {
      Notification.requestPermission().catch(() => {});
    }

    if (!notificationsOpen) {
      setNotificationTab("activity");
      if (chatSyncRef.current?.ready) chatSyncRef.current.wake();
      else if (!requestsLoading) loadRequests(true);
    }
    setNotificationsOpen(!notificationsOpen);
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

  const showPeerActivity =
    activeRoom?.peerId && !activeRoom.blockedByYou && !activeRoom.blockedByPeer;
  const activePeerOnline = showPeerActivity
    ? presence[String(activeRoom.peerId)]
    : false;

  const peerLastSeen = showPeerActivity
    ? Object.hasOwn(lastSeen, String(activeRoom.peerId))
      ? lastSeen[String(activeRoom.peerId)]
      : activeRoom.peerLastSeen
    : null;
  const peerStatus = activePeerOnline ? "online" : formatLastSeen(peerLastSeen);
  const visibleNotifications = ordinaryItems(notifications, locks.locked);
  const unreadNotifications = visibleNotifications.reduce(
    (sum, item) => sum + (item.count || 1),
    0,
  );
  const notificationBadgeCount =
    unreadNotifications +
    messageRequests.filter((request) => request.direction === "incoming")
      .length;

  const homeFilters = useMemo(
    () => [
      { id: "all", label: "All" },
      { id: "unread", label: "Unread" },
      { id: "groups", label: "Groups" },
      ...homeFilterLists.map((list) => ({
        id: `list:${list.id}`,
        label: list.name,
      })),
    ],
    [homeFilterLists],
  );
  const pagerFilters = useMemo(
    () => homeFilters.map(({ id }) => id),
    [homeFilters],
  );
  const homePagerRef = useRef(null);
  const filterScrollPositions = useMemo(
    () => ({ account: homeFilterStorageKey, offsets: new Map() }),
    [homeFilterStorageKey],
  ).offsets;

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
        left: Math.max(
          0,
          Math.min(trigger.left - bounds.left, bounds.width - 220),
        ),
        top: trigger.bottom - bounds.top + 6,
      });
    }
    setFilterActionId(filterId);
  };

  useEffect(() => {
    if (!filterActionId) return undefined;
    const closeOutside = (event) => {
      if (
        event.target.closest?.("[data-filter-actions]") ||
        event.target.closest?.("[data-filter-trigger]")
      )
        return;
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

  const canShowMls = (entry) =>
    Boolean(
      entry &&
      mls.directory?.rows.includes(entry) &&
      ordinaryChat(mlsHidden, entry.name) &&
      (!entry.source || ordinaryChat(mlsHidden, entry.source)),
    );
  const mlsRows = useMemo(
    () =>
      mls.directory?.rows.filter(
        (room) =>
          ordinaryChat(locks.locked, room.name) &&
          (!room.source || ordinaryChat(locks.locked, room.source)),
      ),
    [mls.directory, locks.locked],
  );
  const activeMlsEntry =
    mlsEntry &&
    mls.directory?.rows.find(
      (row) =>
        row.name === mlsEntry.name &&
        row.source === mlsEntry.source &&
        row.roster.device === mlsEntry.roster.device &&
        row.session === mlsEntry.session,
    );
  useEffect(() => {
    if (mlsEntry && !activeMlsEntry) setMlsEntry(null);
  }, [mlsEntry, activeMlsEntry]);
  const encryptedSource = activeMlsEntry?.source;
  useEffect(() => {
    if (!requireMls || !encryptedSource || currentRoom === encryptedSource)
      return;
    const join = () => subscribeToRoom(encryptedSource);
    join();
    socket.on("connect", join);
    return () => {
      socket.off("connect", join);
      if (socket.connected) socket.emit("leaveRoom", encryptedSource);
    };
  }, [encryptedSource, currentRoom, subscribeToRoom]);
  const sortedHomeRooms = useMemo(() => {
    return conversationRows(
      ordinaryRooms,
      roomPreviews,
      mlsRows,
      mls.counts,
      mls.labels,
    );
  }, [ordinaryRooms, roomPreviews, mlsRows, mls.counts, mls.labels]);

  const getFilterRooms = useCallback(
    (id) => {
      if (id === "unread")
        return sortedHomeRooms.filter((room) => room.unreadCount > 0);
      if (id === "groups")
        return sortedHomeRooms.filter((room) => !isDirectRoom(room));
      const list = homeFilterLists.find((item) => `list:${item.id}` === id);
      if (!list) return sortedHomeRooms;
      const people = new Set((list.peopleIds || []).map(String));
      const groups = new Set(list.groupNames || []);
      return sortedHomeRooms.filter((room) =>
        isDirectRoom(room)
          ? people.has(String(room.peerId))
          : groups.has(room.name),
      );
    },
    [sortedHomeRooms, homeFilterLists],
  );
  const homeRooms = useMemo(
    () => getFilterRooms(homeFilter),
    [getFilterRooms, homeFilter],
  );

  const listRef = useRef(null);
  const positions = useRef(null);
  const captureFilterRows = () => {
    if (!motionAllowed() || homeRooms.length > 40 || !listRef.current) return;
    positions.current = new Map(
      Array.from(listRef.current.children, (row) => [
        row.dataset.room,
        row.offsetTop,
      ]),
    );
  };
  useLayoutEffect(() => {
    const old = positions.current;
    positions.current = null;
    if (!old || !listRef.current || listRef.current.childElementCount > 40)
      return;
    for (const row of listRef.current.children) {
      const previous = old.get(row.dataset.room);
      const dy =
        previous === undefined
          ? 3
          : Math.max(-12, Math.min(12, previous - row.offsetTop));
      if (dy)
        animateInteraction(
          row,
          [
            {
              translate: `0 ${dy}px`,
              opacity: previous === undefined ? 0.6 : 1,
            },
            { translate: "0 0", opacity: 1 },
          ],
          160,
        );
    }
  }, [homeRooms]);
  const filterActionList = homeFilterLists.find(
    (list) => `list:${list.id}` === filterActionId,
  );
  const filterActionRooms = ordinaryRooms.filter((room) => {
    if (room.historyCleared) return false;
    if (filterActionId === "all") return true;
    if (filterActionId === "unread") return (room.unreadCount || 0) > 0;
    if (filterActionId === "groups") return !isDirectRoom(room);
    if (!filterActionList) return false;
    return isDirectRoom(room)
      ? (filterActionList.peopleIds || [])
          .map(String)
          .includes(String(room.peerId))
      : (filterActionList.groupNames || []).includes(room.name);
  });
  const filterActionIsMuted =
    filterActionRooms.length > 0 &&
    filterActionRooms.every((room) => room.muted);

  const muteFilterRooms = async () => {
    if (!filterActionRooms.length || filterActionBusy) return;
    setFilterActionBusy(true);
    try {
      await Promise.all(
        filterActionRooms.map((room) =>
          updateChatPreference(room, "muted", !filterActionIsMuted),
        ),
      );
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
    const next = homeFilterLists.filter(
      (list) => list.id !== filterActionList.id,
    );
    setHomeFilterLists(next);
    writeCache(homeFilterStorageKey, next);
    filterScrollPositions.delete(filterActionId);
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
  useEffect(() => {
    if (!selectedHomeChatNames.length) return;
    const visible = new Set(
      sortedHomeRooms.filter(selectableChat).map((room) => room.name),
    );
    const next = selectedHomeChatNames.filter((name) => visible.has(name));
    if (next.length !== selectedHomeChatNames.length)
      setSelectedHomeChatNames(next);
  }, [sortedHomeRooms, selectedHomeChatNames]);
  const selectedHomeChats = selectedHomeChatNames.length
    ? sortedHomeRooms.filter(
        (room) => selectedHomeChatSet.has(room.name) && selectableChat(room),
      )
    : [];
  const selectedChatsPinned =
    selectedHomeChats.length > 0 &&
    selectedHomeChats.every((room) => room.pinned);
  const selectedChatsMuted =
    selectedHomeChats.length > 0 &&
    selectedHomeChats.every((room) => room.muted);
  const selectedChatsPinPending = selectedHomeChats.some((room) =>
    chatPreferences.pending.has(JSON.stringify([room.name, "pinned"])),
  );
  const selectedChatsMutePending = selectedHomeChats.some((room) =>
    chatPreferences.pending.has(JSON.stringify([room.name, "muted"])),
  );
  const chatSelectionActions = {
    count: selectedHomeChats.length,
    allPinned: selectedChatsPinned,
    allMuted: selectedChatsMuted,
    pinPending: selectedChatsPinPending,
    mutePending: selectedChatsMutePending,
    onClose: () => setSelectedHomeChatNames([]),
    onPin: () => {
      setSelectedHomeChatNames([]);
      return Promise.all(selectedHomeChats.map(room =>
        updateChatPreference(room, "pinned", !selectedChatsPinned)));
    },
    onMute: () => {
      setSelectedHomeChatNames([]);
      return Promise.all(selectedHomeChats.map(room =>
        updateChatPreference(room, "muted", !selectedChatsMuted)));
    },
    onDelete: async () => {
      if (!selectedHomeChats.length || deletingChatForMe) return;
      if (selectedHomeChats.length === 1) {
        const [room] = selectedHomeChats;
        setSelectedHomeChatNames([]);
        requestClearHistory(room);
        return;
      }
      const approved = await confirm({
        title: `Delete ${selectedHomeChats.length} chats?`,
        description:
          "Remove these chats from Home and clear their history here? You stay in groups. Other people keep their messages.",
        confirmLabel: "Delete chats",
      });
      if (!approved) return;
      setSelectedHomeChatNames([]);
      setDeletingChatForMe(true);
      let deleted = 0;
      let pending = false;
      try {
        for (const room of selectedHomeChats) {
          if (!mountedRef.current) break;
          try {
            await deleteHomeChat(room);
            deleted++;
          } catch (error) {
            pending ||= error.code === "pending_messages";
          }
        }
        if (deleted !== selectedHomeChats.length)
          notify.warning(
            `${deleted} of ${selectedHomeChats.length} chats deleted. ` +
              (pending
                ? "Chats with unsent messages were kept."
                : "Try again for the remaining chats."),
          );
        else notify.success(`${deleted} chats deleted.`);
      } finally {
        setDeletingChatForMe(false);
      }
    },
  };

  const chatVisible = Boolean(
    currentRoom &&
    !homeSearchOpen &&
    !viewProfileId &&
    !showProfile &&
    !accountOpen &&
    !privateRoomPage,
  );

  if (!locks.locked)
    return (
      <div className="h-app grid place-items-center bg-fog-50 dark:bg-coal dark:text-white">
        {locks.unavailable && (
          <button onClick={locks.check}>
            Device privacy unavailable. Retry
          </button>
        )}
      </div>
    );
  const linkedRoom =
    activeMlsEntry?.source &&
    ordinaryRooms.find((room) => matchesSource(room, activeMlsEntry));
  const verificationFor = (source) => {
    const entry =
      source &&
      mls.directory?.rows.find(
        (item) => matchesSource(source, item) && canShowMls(item),
      );
    return entry && { entry, runtime: mls.directory.runtime.room(entry.name) };
  };
  const contact =
    linkedRoom?.isDirect &&
    !linkedRoom.blockedByPeer &&
    !linkedRoom.blockedByYou
      ? linkedRoom.peerId
      : null;
  const contactOnline = contact ? presence[contact] : undefined;
  const contactSeen =
    contact &&
    (Object.hasOwn(lastSeen, contact)
      ? lastSeen[contact]
      : linkedRoom.peerLastSeen);
  const contactStatus = contactOnline
    ? "online"
    : formatLastSeen(contactSeen) || (contactOnline === false ? "offline" : "");
  const viewingPeer =
    activeMlsEntry?.isDirect &&
    activeMlsEntry.peer === String(viewProfileId) &&
    canShowMls(activeMlsEntry);
  const contactRoom =
    viewProfileId &&
    (viewingPeer
      ? linkedRoom
      : ordinaryRooms.find(
          (room) =>
            isDirectRoom(room) && String(room.peerId) === String(viewProfileId),
        ));
  if (
    MlsRoom &&
    canShowMls(activeMlsEntry) &&
    !viewProfileId &&
    !privateRoomPage
  )
    return (
      <MlsRoom
        key={activeMlsEntry.name}
        directory={mls.directory}
        entry={activeMlsEntry}
        profiles={allProfiles}
        source={linkedRoom}
        activity={
          requireMls &&
          linkedRoom && (
            <RoomActivity
              key={encryptedSource}
              currentRoom={encryptedSource}
              direct={activeMlsEntry.isDirect}
              userId={user.id}
              activePeerOnline={contactOnline}
              peerStatus={
                contactStatus ||
                (activeMlsEntry.group
                  ? Object.entries(activeMlsEntry.roster.names)
                      .filter(([id]) => linkedRoom.memberIds?.includes(id))
                      .map(([id, name]) =>
                        id === String(user.id)
                          ? "You"
                          : allProfiles[id]?.displayName || name,
                      )
                      .join(", ")
                  : "")
              }
            />
          )
        }
        onOpenProfile={(id) =>
          navigateScreen("forward", () => setViewProfileId(id))
        }
        onPreference={(key) =>
          updateChatPreference(linkedRoom, key, !linkedRoom[key])
        }
        onDetails={
          activeMlsEntry.isDirect || linkedRoom
            ? () =>
                navigateScreen("forward", () =>
                  activeMlsEntry.isDirect
                    ? setViewProfileId(activeMlsEntry.peer)
                    : setPrivateRoomPage(linkedRoom.name),
                )
            : undefined
        }
        onHistory={
          linkedRoom &&
          !linkedRoom.historyCleared &&
          (activeMlsEntry.fixture ||
            linkedRoom.preview ||
            roomPreviews[linkedRoom.name])
            ? () =>
                navigateScreen("forward", () => {
                  setViewProfileId(null);
                  setPrivateRoomPage("");
                  enterRoom(linkedRoom.name, true);
                })
            : undefined
        }
        onBack={() => navigateScreen("chat-back", () => setMlsEntry(null))}
      />
    );
  if (currentRoom && !chatAuthorized(locks, currentRoom))
    return (
      <button className="h-app w-full" onClick={leaveRoom}>
        Return to chats
      </button>
    );

  return (
    <div className="h-app flex min-h-0 overflow-hidden bg-fog-50 text-ink-900 dark:bg-coal dark:text-neutral-100">
      <section className="flex min-h-0 min-w-0 w-full flex-1 flex-col overflow-hidden">
        <header
          data-chat-header
          data-selecting={
            messageSelection || selectedHomeChatNames.length
              ? "true"
              : undefined
          }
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
                  onClick={() =>
                    navigateScreen("back", () => {
                      if (viewProfileId) setViewProfileId(null);
                      else if (showProfile) setShowProfile(false);
                      else if (accountOpen && settingsSection)
                        setSettingsSection("");
                      else if (accountOpen) setAccountOpen(false);
                      else setPrivateRoomPage("");
                    })
                  }
                  aria-label="Back"
                  className="-ml-2 grid h-10 w-10 shrink-0 place-items-center rounded-xl text-ink-600 transition hover:bg-fog-100 hover:text-iris-600 active:scale-95 dark:text-neutral-200 dark:hover:bg-white/10 dark:hover:text-iris-300"
                >
                  <FiArrowLeft size={22} />
                </button>
              ) : currentRoom ? (
                <button
                  type="button"
                  onClick={() => navigateScreen("chat-back", leaveRoom)}
                  aria-label="Back to chats"
                  title="Back to chats"
                  className="-ml-2 grid h-10 w-10 shrink-0 place-items-center rounded-xl text-ink-600 transition hover:bg-fog-100 dark:text-neutral-200 dark:hover:bg-white/10"
                >
                  <FiArrowLeft size={22} />
                </button>
              ) : (
                <div className="flex min-w-0 ml-2 items-center gap-2">
                  <h1 className="font-display text-2xl truncate font-bold tracking-tight text-ink-900 dark:text-white">
                    Whisper
                  </h1>
                </div>
              )}

              <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-2.5">
                {viewProfileId ? (
                  <h1 className="truncate ui-heading font-bold tracking-tight">
                    Profile
                  </h1>
                ) : showProfile ? (
                  <h1 className="truncate ui-heading font-bold tracking-tight text-ink-900 dark:text-white">
                    Profile
                  </h1>
                ) : accountOpen ? (
                  settingsSection ? (
                    <h1 className="truncate ui-heading font-bold">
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
                    <RoomIcon icon={activeRoom?.icon} size={40} />
                    <h1 className="truncate ui-heading font-bold tracking-tight text-ink-900 dark:text-white">
                      {chatTitle(activeRoom)}
                    </h1>
                  </>
                ) : currentRoom ? (
                  activeRoomIsDirect && activeRoom?.peerId ? (
                    <button
                      type="button"
                      onClick={() =>
                        navigateScreen("forward", () =>
                          setViewProfileId(activeRoom.peerId),
                        )
                      }
                      title="View profile"
                      className="flex min-w-0 items-center gap-2.5 rounded-xl text-left transition"
                    >
                      <span className="relative flex shrink-0 items-center justify-center">
                        <Avatar
                          name={
                            activeRoom.peerUsername || activeRoom.displayName
                          }
                          avatar={
                            allProfiles[String(activeRoom.peerId)]?.avatar ??
                            activeRoom.peerAvatar
                          }
                          size={40}
                        />
                      </span>

                      <span className="flex min-w-0 flex-col justify-center gap-0.5">
                        <span className="block truncate ui-heading font-bold capitalize leading-tight tracking-tight text-ink-900 dark:text-white">
                          {allProfiles[String(activeRoom.peerId)]
                            ?.displayName || chatTitle(activeRoom)}
                        </span>

                        <RoomActivity
                          key={currentRoom}
                          direct
                          currentRoom={currentRoom}
                          userId={user?.id}
                          peerStatus={peerStatus}
                          activePeerOnline={activePeerOnline}
                        />
                      </span>
                    </button>
                  ) : activeRoom && !activeRoomIsDirect ? (
                    <button
                      type="button"
                      onClick={() =>
                        navigateScreen("forward", () =>
                          openPrivateRoom(activeRoom),
                        )
                      }
                      title="View group details"
                      className="flex min-w-0 items-center gap-2.5 rounded-xl text-left transition"
                    >
                      <RoomIcon icon={activeRoom?.icon} size={40} />

                      <span className="min-w-0">
                        <span className="block truncate ui-heading font-bold tracking-tight text-ink-900 dark:text-white">
                          {chatTitle(activeRoom)}
                        </span>
                        <RoomActivity
                          key={currentRoom}
                          currentRoom={currentRoom}
                          userId={user?.id}
                        />
                      </span>
                    </button>
                  ) : (
                    <>
                      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-iris-500/10 text-iris-600 dark:bg-iris-500/15 dark:text-iris-300">
                        <FiMessageCircle size={18} />
                      </span>

                      <div className="min-w-0">
                        <h1 className="truncate ui-heading font-bold tracking-tight text-ink-900 dark:text-white">
                          {chatTitle(activeRoom)}
                        </h1>
                      </div>
                    </>
                  )
                ) : null}
              </div>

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
                <div ref={notificationsRef} className="relative shrink-0">
                  <button
                    type="button"
                    onClick={toggleNotifications}
                    aria-label="Notifications"
                    aria-expanded={notificationsOpen}
                    className="relative grid h-11 w-11 place-items-center rounded-xl text-ink-600 transition hover:bg-fog-100 dark:text-neutral-200 dark:hover:bg-white/10"
                  >
                    <FiBell size={21} />

                    <CountBadge
                      count={Math.min(notificationBadgeCount, 99)}
                      className="absolute right-1 top-1 grid h-4 min-w-4 place-items-center rounded-full bg-iris-600 px-1 text-[0.5625rem] font-bold text-ink-950"
                    />
                  </button>

                  <AnimatePresence initial={false}>
                    {notificationsOpen && (
                      <NotificationsPopover
                        tab={notificationTab}
                        setTab={setNotificationTab}
                        activity={visibleNotifications}
                        rooms={ordinaryRooms}
                        requests={messageRequests}
                        loading={requestsLoading}
                        error={requestsError}
                        pending={requestActions.pending}
                        onRefresh={loadRequests}
                        onAction={respondToRequest}
                        onOpenRoom={(roomName) => {
                          enterRoom(roomName);
                          setNotificationsOpen(false);
                        }}
                        onClear={clearNotifications}
                      />
                    )}
                  </AnimatePresence>
                </div>

                <div className="relative shrink-0" ref={accountRef}>
                  <button
                    type="button"
                    onClick={() =>
                      navigateScreen("forward", () => {
                        setHomeSearchOpen(false);
                        setAccountOpen((open) => !open);
                        setShowProfile(false);
                        setSettingsSection("");
                      })
                    }
                    aria-expanded={accountOpen}
                    aria-label="Account menu"
                    className="ui-action flex items-center gap-1.5 rounded-xl px-1.5 transition hover:bg-fog-100 dark:hover:bg-white/10 sm:px-2"
                  >
                    <Avatar name={username} avatar={user?.avatar} size={40} />

                    <span className="hidden max-w-28 truncate text-sm font-semibold sm:block">
                      {displayName}
                    </span>
                  </button>
                </div>
              </div>
            </>
          )}
        </header>

        <div className="screen-content relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          <AnimatePresence initial={false}>
            {!homeSearchOpen &&
              currentRoom &&
              chatSearchOpen &&
              !viewProfileId &&
              !showProfile &&
              !accountOpen &&
              !privateRoomPage && (
                <MotionPanel
                  origin="left center"
                  fromScale={0.97}
                  className="flex shrink-0 items-center gap-2 border-b border-fog-200 bg-white page-gutter py-2 dark:border-white/10 dark:bg-coal-raised"
                >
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
                </MotionPanel>
              )}
          </AnimatePresence>
          {!currentRoom &&
            !viewProfileId &&
            !showProfile &&
            !accountOpen &&
            !privateRoomPage &&
            !homeSearchOpen && (
              <div className="shrink-0 bg-fog-50 page-gutter pt-1 pb-2 dark:bg-coal">
                <button
                  type="button"
                  data-home-search-bar
                  onClick={() =>
                    navigateScreen("search", () => {
                      setHomeSearchOpen(true);
                      searchKeyboardVisible.current =
                        Capacitor.getPlatform() === "android";
                    })
                  }
                  aria-label="Search messages and people"
                  className="mx-auto flex min-h-12 w-full max-w-[800px] items-center gap-3 rounded-full border border-fog-200 bg-white px-5 text-left text-base text-ink-500 shadow-sm transition hover:border-iris-300 dark:border-white/10 dark:bg-coal-raised dark:text-neutral-400 sm:text-base"
                >
                  <FiSearch size={20} className="shrink-0" />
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
              hiddenRooms={locks.locked}
              token={token}
              rooms={ordinaryRooms}
              readStorage={readSearchStorage}
              historyRevision={historyRevision}
              viewer={user}
              onClose={() => {
                navigateScreen("search-back", () => setHomeSearchOpen(false));
                if (Capacitor.getPlatform() === "android")
                  Keyboard.hide().catch(() => {});
              }}
              onChat={(room) => navigateScreen("chat", () => joinRoom(room))}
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
                    !room.peerDeleted &&
                    String(room.peerId) === String(person.id),
                );
                if (existing) navigateScreen("chat", () => joinRoom(existing));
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
                joinRoom(room || { name: message.room }, true);
                setSearchMessageTarget({
                  room: message.room,
                  id: String(message._id),
                });
              }}
            />
          ) : viewProfileId ? (
            <ContactPage
              key={viewProfileId}
              verification={
                viewingPeer
                  ? {
                      entry: activeMlsEntry,
                      runtime: mls.directory.runtime.room(activeMlsEntry.name),
                    }
                  : verificationFor(contactRoom)
              }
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
              room={contactRoom}
              rooms={ordinaryRooms}
              onViewerChange={onProfileChange}
              onMute={(room) =>
                updateChatPreference(room, "muted", !room.muted)
              }
              onClearChat={clearChatForMe}
              onOpenGroup={joinRoom}
              onForward={(message) => {
                setForwardingMessage(message);
              }}
              onBack={() =>
                navigateScreen("back", () => setViewProfileId(null))
              }
            />
          ) : showProfile ? (
            <ProfilePage
              user={user}
              token={token}
              onSave={onProfileChange}
              onBack={() => navigateScreen("back", () => setShowProfile(false))}
            />
          ) : accountOpen ? (
            <SettingsPage
              encryptionAccount={mls}
              encryptedChats={mls.directory?.rows.filter(canShowMls)}
              user={user}
              token={token}
              rooms={ordinaryRooms}
              chatLocks={locks}
              storageCacheRef={storageCacheRef}
              onSave={onProfileChange}
              onProfile={() =>
                navigateScreen("forward", () => setShowProfile(true))
              }
              onLogout={onLogout}
              toggleTheme={toggleTheme}
              themeMode={themeMode}
              setThemeMode={setThemeMode}
              fontSizeMode={fontSizeMode}
              setFontSizeMode={setFontSizeMode}
              onCheckUpdate={onCheckUpdate}
              section={settingsSection}
              setSection={(section) =>
                navigateScreen(section ? "forward" : "back", () =>
                  setSettingsSection(section),
                )
              }
            />
          ) : privateRoomPage ? (
            <PrivateRoomPage
              key={privateRoomPage}
              verificationFor={verificationFor}
              onMemberAdded={(source, id, username) => {
                void mls.directory?.runtime
                  ?.memberAdded(source, id, username)
                  .catch(() =>
                    notify.warning(
                      "Couldn’t finish group setup. Check group members.",
                    ),
                  );
              }}
              roomName={privateRoomPage}
              initialRoom={roomDetailsCacheRef.current.get(privateRoomPage)}
              detailsRevision={
                roomDetailsVersionsRef.current.get(privateRoomPage) || 0
              }
              loadDetails={getRoomDetails}
              token={token}
              viewerId={user?.id}
              chatRoom={rooms.find((room) => room.name === privateRoomPage)}
              messages={messages}
              historyRevision={historyRevision}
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
              onChanged={refreshChangedRooms}
              onMute={(room) =>
                updateChatPreference(room, "muted", !room.muted)
              }
              onClearChat={clearChatForMe}
              onForward={(message) => {
                setForwardingMessage(message);
              }}
              onHideMessage={hideMessage}
            />
          ) : currentRoom ? null : (
            <div className="relative flex min-h-0 flex-1">
              <main className="flex min-h-0 min-w-0 flex-1 flex-col bg-fog-50 dark:bg-coal">
                <div className="page-gutter shrink-0 pt-[var(--page-gutter)]">
                  <div className="mx-auto max-w-[800px]">
                    <div
                      ref={filterBarRef}
                      className="relative mb-4 flex flex-wrap items-center gap-2 px-1"
                      role="tablist"
                      aria-label="Chat filters"
                    >
                      {[...homeFilters, { id: "add", label: "" }].map(
                        ({ id, label }) => {
                          if (id === "add") {
                            return (
                              <button
                                key="add-filter"
                                type="button"
                                onClick={() => {
                                  tapHaptic();
                                  setCreateHomeFilterOpen(true);
                                }}
                                aria-label="Create filter list"
                                title="Create filter list"
                                className="inline-flex min-h-8 min-w-8 flex-none items-center justify-center rounded-full border border-fog-200 bg-white text-ink-600 transition hover:bg-fog-100 dark:border-white/10 dark:bg-coal-raised dark:text-neutral-300 dark:hover:bg-white/10"
                              >
                                <FiPlus size={17} />
                              </button>
                            );
                          }
                          const unread =
                            id === "unread"
                              ? sortedHomeRooms.reduce(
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
                              data-filter-id={id}
                              role="tab"
                              aria-selected={selected}
                              onPointerDown={(event) => {
                                if (
                                  event.pointerType !== "mouse" ||
                                  event.button === 0
                                )
                                  startFilterLongPress(id, event.currentTarget);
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
                                homePagerRef.current?.goTo(id);
                              }}
                              className={`relative inline-flex min-h-8 max-w-[160px] flex-none items-center justify-center gap-1.5 rounded-full border px-3 py-1 text-sm font-medium sm:px-4 ${
                                selected
                                  ? "border-iris-500 bg-iris-500/10 text-iris-700 dark:text-iris-300"
                                  : "border-fog-200 bg-white text-ink-600 hover:border-iris-300 dark:border-white/10 dark:bg-coal-raised dark:text-neutral-300"
                              }`}
                            >
                              <span className="truncate">{label}</span>
                              <CountBadge
                                count={unread}
                                className="grid h-4 min-w-4 place-items-center rounded-full bg-iris-600 px-1 text-[0.625rem] font-bold text-ink-950"
                              />
                            </button>
                          );
                        },
                      )}
                      <AnimatePresence initial={false}>
                        {filterActionId && (
                          <MotionPanel
                            data-filter-actions="true"
                            role="menu"
                            aria-label={`${filterActionList?.name || { all: "All", unread: "Unread", groups: "Groups" }[filterActionId] || "Filter"} actions`}
                            style={{
                              left: filterActionPosition.left,
                              top: filterActionPosition.top,
                            }}
                            className="absolute z-40 w-max min-w-[88px] max-w-[calc(100vw-3rem)] overflow-hidden rounded-xl border border-fog-200 bg-white p-1 shadow-[0_12px_32px_rgba(0,0,0,0.2)] dark:border-white/10 dark:bg-coal-raised"
                          >
                            <button
                              type="button"
                              role="menuitem"
                              disabled={
                                !filterActionRooms.length || filterActionBusy
                              }
                              onClick={muteFilterRooms}
                              className="flex min-h-8 w-full items-center gap-1.5 rounded-xl px-2 text-left text-xs font-medium text-ink-800 transition hover:bg-fog-100 disabled:opacity-50 dark:text-neutral-100 dark:hover:bg-white/5"
                            >
                              {filterActionIsMuted ? (
                                <FiBell size={14} />
                              ) : (
                                <FiBellOff size={14} />
                              )}
                              {filterActionBusy
                                ? "Updating…"
                                : filterActionIsMuted
                                  ? "Unmute"
                                  : "Mute"}
                            </button>
                            {filterActionList && (
                              <button
                                type="button"
                                role="menuitem"
                                disabled={filterActionBusy}
                                onClick={deleteHomeFilter}
                                className="flex min-h-8 w-full items-center gap-1.5 rounded-xl px-2 text-left text-xs font-medium text-red-600 transition hover:bg-red-500/5 disabled:opacity-50 dark:text-red-400"
                              >
                                <FiTrash2 size={14} />
                                Delete
                              </button>
                            )}
                          </MotionPanel>
                        )}
                      </AnimatePresence>
                    </div>
                  </div>
                </div>
                <HomeFilterPager
                  ref={homePagerRef}
                  filters={pagerFilters}
                  active={homeFilter}
                  onChange={setHomeFilter}
                  disabled={Boolean(
                    selectedHomeChatNames.length ||
                    filterActionId ||
                    homeSearchOpen,
                  )}
                  scrollPositions={filterScrollPositions}
                  onDragStart={() => {
                    endHomeLongPress();
                    return !homeLongPress.current.fired;
                  }}
                  renderPage={(id, scrollRef, initialScroll) => {
                    const pageRooms =
                      id === homeFilter ? homeRooms : getFilterRooms(id);
                    return (
                      <div className="page-gutter mx-auto max-w-[calc(800px+var(--page-gutter)+var(--page-gutter))] pb-[calc(var(--safe-bottom)+6.5rem)]">
                        {id === "all" && mls.unavailable && (
                          <button
                            type="button"
                            onClick={mls.retry}
                            className="w-full py-3 text-sm"
                          >
                            Private rooms unavailable. Retry
                          </button>
                        )}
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
                        {pageRooms.length ? (
                          <HomeConversationList
                            rooms={pageRooms}
                            previews={roomPreviews}
                            selected={selectedHomeChatSet}
                            actions={homeRowActionsRef}
                            scrollRef={scrollRef}
                            initialScroll={initialScroll}
                            listRef={id === homeFilter ? listRef : null}
                          />
                        ) : (
                          <div role="status" className="px-6 py-14 text-center">
                            <p className="text-sm text-ink-600 dark:text-neutral-400">
                              {id === "unread"
                                ? "No unread chats"
                                : id === "groups"
                                  ? "No groups"
                                  : id === "all"
                                    ? "No chats"
                                    : "No chats in this filter"}
                            </p>
                          </div>
                        )}
                      </div>
                    );
                  }}
                />
              </main>
              <nav
                ref={quickActionsRef}
                aria-label="Quick actions"
                className="absolute bottom-[calc(var(--safe-bottom)+5rem)] right-7 z-20 sm:right-6"
              >
                <AnimatePresence initial={false}>
                  {quickActionsOpen && (
                    <MotionPanel className="absolute bottom-full right-0 mb-3 flex flex-col items-center gap-2.5">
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
                    </MotionPanel>
                  )}
                </AnimatePresence>
                <button
                  type="button"
                  onClick={() => {
                    tapHaptic();
                    setQuickActionsOpen((open) => !open);
                  }}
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
          {currentRoom && (
            <div
              aria-hidden={chatVisible ? undefined : true}
              inert={chatVisible ? undefined : ""}
              className={`flex min-h-0 flex-1 flex-col overflow-hidden bg-[#f2f2f2] dark:bg-coal ${chatVisible ? "" : "invisible absolute inset-0 pointer-events-none"}`}
            >
              <Messages
                privateTextOnly={requireMls}
                arrivalHandler={arrivalHandler}
                onSelectionChange={setMessageSelection}
                selectionActionsRef={messageActionsRef}
                onCopy={clipboard.copy}
                messages={timelineRows}
                lookupMessages={messages}
                hasOlder={Boolean(
                  searchTerm ? searchPage?.nextCursor : olderCursor,
                )}
                hasNewer={!searchTerm && Boolean(newerCursor)}
                loadingPage={searchTerm ? searchLoadingMore : loadingPage}
                pageError={searchTerm ? searchPageError : pageError}
                onLoadOlder={
                  searchTerm
                    ? loadOlderMatches
                    : () => loadHistoryPage({ before: olderCursor })
                }
                onLoadNewer={() => loadHistoryPage({ after: newerCursor })}
                onJumpMissing={(id) => {
                  setChatSearch("");
                  setSearchMessageTarget({ room: currentRoom, id: String(id) });
                }}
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
                canModerateMessages={Boolean(
                  !activeRoomIsDirect && activeRoom?.isAdmin,
                )}
                loadError={historyLoadError}
                onRetryLoad={() => retryHistoryRef.current()}
                onStartEdit={setEditingMessage}
                onDeleteMessage={deleteMessage}
                onReply={(message) => {
                  setReplyingTo(message);
                  const input = composerInputRef.current;
                  if (!input) return;
                  input.focus({ preventScroll: true });
                  if (Capacitor.getPlatform() === "android")
                    Keyboard.show().catch(() => {});
                }}
                pendingReactions={reactions.pending}
                onReact={reactToMessage}
                onRetryMessage={(message) =>
                  outboxRef.current
                    ?.retry(message.outboxId)
                    .catch((error) =>
                      notify.fail(error, "Couldn't retry this operation."),
                    )
                }
                onDiscardPending={(message) =>
                  outboxRef.current
                    ?.discard(message.outboxId)
                    .catch((error) =>
                      notify.fail(error, "Couldn't remove this operation."),
                    )
                }
                onForwardMessage={
                  requireMls
                    ? undefined
                    : (message) => {
                        setForwardingMessage(message);
                      }
                }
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

              {requireMls ? (
                <button
                  type="button"
                  className="w-full border-t border-fog-200 p-3 text-sm dark:border-white/10"
                  onClick={() => {
                    const entry = mls.directory?.rows.find(
                      (row) => row.source === currentRoom && canShowMls(row),
                    );
                    if (entry) {
                      leaveRoom();
                      setMlsEntry(entry);
                    } else if (mls.directory) {
                      historyOnlyRoom.current = "";
                      void mls.directory.refresh();
                    } else mls.retry();
                  }}
                >
                  {mls.directory?.rows.some(
                    (row) => row.source === currentRoom && canShowMls(row),
                  )
                    ? "Older messages · Read only · Return to private chat"
                    : messages.length
                      ? "Older messages · Read only · Check for private chat"
                      : mls.unavailable
                        ? "Encryption unavailable · Retry"
                        : "Setting up private chat · Retry"}
                </button>
              ) : activeRoom?.blockedByYou ||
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
                  account={user.id}
                  active={chatVisible}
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
                  onSendMedia={sendMedia}
                  replying={replyingTo}
                  onCancelReply={() => setReplyingTo(null)}
                />
              )}
            </div>
          )}
        </div>
      </section>

      <AnimatePresence initial={false}>
        {groupMember && (
          <Modal
            key="Modal"
            hideHeader
            hideCloseButton
            title="Member profile"
            onClose={() => setGroupMember(null)}
          >
            <RoomMemberPage
              key={`${groupMember.room}:${groupMember.id}`}
              compact
              initialProfile={
                profiles[String(groupMember.id)] || groupMember.profile
              }
              initialRoom={groupMember.roomDetails}
              detailsRevision={
                roomDetailsVersionsRef.current.get(groupMember.room) || 0
              }
              loadDetails={getRoomDetails}
              initialViewerAdmin={
                rooms.find((room) => room.name === groupMember.room)?.isAdmin
              }
              userId={groupMember.id}
              roomName={groupMember.room}
              viewerId={user?.id}
              token={token}
              onBack={() => setGroupMember(null)}
              onChanged={refreshChangedRooms}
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
            key="CreatePrivateRoomModal"
            createPrivateRoom={createPrivateRoom}
            onClose={() => setShowCreate(false)}
          />
        )}

        {createHomeFilterOpen && (
          <HomeFilterModal
            key="HomeFilterModal"
            token={token}
            rooms={rooms}
            viewer={user}
            onSave={saveHomeFilter}
            onClose={() => setCreateHomeFilterOpen(false)}
          />
        )}

        {showJoinPrivate && (
          <JoinPrivateRoomModal
            key="JoinPrivateRoomModal"
            token={token}
            onJoin={joinPrivateRoomRequest}
            onClose={() => setShowJoinPrivate(false)}
          />
        )}

        {showDirectMessage && (
          <DirectMessageModal
            key="DirectMessageModal"
            token={token}
            initialUsername={directUsername}
            initialResult={directLookup}
            onStart={startDirectMessage}
            onClose={() => setShowDirectMessage(false)}
          />
        )}
        {forwardingMessage && (
          <ForwardMessageModal
            key="ForwardMessageModal"
            rooms={ordinaryRooms}
            busy={forwardBusy}
            onForward={forwardMessage}
            onClose={() => {
              if (!forwardBusy) setForwardingMessage(null);
            }}
          />
        )}
      </AnimatePresence>
      <AnimatePresence>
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
                  Leave <strong>{chatTitle(roomConfirmation.room)}</strong>?
                  Your history will be cleared. Others keep theirs.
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
      </AnimatePresence>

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
              Remove{" "}
              <span className="font-semibold text-ink-800 dark:text-white">
                {chatTitle(clearHistoryTarget)}
              </span>{" "}
              from Home and clear its history on this device? Others keep their
              messages.
              {!clearHistoryTarget.isDirect &&
                " You’ll stay in the group."}{" "}
              Search by name to reopen it, or wait for a new message.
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
