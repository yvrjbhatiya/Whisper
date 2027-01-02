import { projectReaction } from "../lib/reactionState";
import { AnimatePresence } from "framer-motion";
import MotionPanel from "./MotionPanel";
import { animateInteraction, createArrivalQueue, motionAllowed, motionTiming } from "../lib/motion";
import { lazy, memo, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import { estimateMessageHeight, matchesMessage, timelineKey } from "../lib/timelineView";
import { tapHaptic } from "../lib/feedback";
import {
  FiArrowDown,
  FiTrash2,
  FiCheck,
  FiX,
  FiPlus,
  FiClock,
  FiAlertCircle,
  FiChevronUp,
  FiChevronDown,
} from "react-icons/fi";
import { GoShareAndroid } from "react-icons/go";
import { MdBlock } from "react-icons/md";
import Avatar from "./Avatar";
import { EncryptionNotice } from "./EncryptionRow";
import VoiceMessage from "./VoiceMessage";
import AttachmentMessage from "./AttachmentMessage";
import MessageText from "./MessageText";
import { captionable, mediaCaption, messageLabel } from "../lib/messageLabel";
import { isGiphyMedia } from "../lib/giphy";
import { GifMessage } from "./Giphy";
import { GifPreview } from "./PrivatePreview";
import StickerArt from "./StickerArt";
import ReplyPreview from "./ReplyPreview";
import SwipeToReply from "./SwipeToReply";
import { formatTime, dayLabel } from "../lib/config";
import { groupActivityText } from "../lib/groupActivity";
import { senderHue, standaloneEmojiCount } from "../lib/messageLayout";
import "./messageLayout.css";

const EmojiPicker = lazy(() => import("emoji-picker-react"));
const DEFAULT_REACTIONS = ["👍", "❤️", "😂", "😮", "😢", "🙏"];
const MAX_RECENT_REACTIONS = 30;
const deletedMessageLabel = (message, viewerId, mine) => {
  if (message.pendingState) return "Removal pending…";
  const deletedByViewer = message.deletedByUserId && String(message.deletedByUserId) === String(viewerId);
  if (message.deletedByAdmin && !deletedByViewer)
    return `The message was deleted by ${message.deletedByUsername || "an admin"}`;
  if (deletedByViewer || (!message.deletedByUserId && mine)) return "You deleted this message";
  return "This message was deleted";
};

const hasOther = (list, senderId) =>
  (list || []).some((id) => String(id) !== String(senderId));

function Ticks({ msg }) {
  const pending = Boolean(msg.pendingState);
  const failed = msg.pendingState === "failed";
  const read = hasOther(msg.readBy, msg.userId);
  const delivered = read || hasOther(msg.deliveredTo, msg.userId);
  const label = pending ? ({ failed: "Failed", uploading: "Uploading", sending: "Sending" }[msg.pendingState] || "Pending")
    : read ? "Read" : delivered ? "Delivered" : "Sent";
  const color = read ? "text-iris-300" : "text-white/80";

  return (
    <span
      className="message-ticks"
      aria-label={label}
      title={label}
    >
      <FiClock size={16} opacity={pending && !failed ? 1 : 0} />
      {failed && <FiAlertCircle size={16} />}
      <FiCheck size={16} strokeWidth={3} className={color} opacity={pending ? 0 : 1}
        style={{ transform: delivered ? "translateX(-3px)" : "none" }} />
      <FiCheck size={16} strokeWidth={3} className={color} opacity={!pending && delivered ? 1 : 0}
        style={{ transform: "translateX(3px)" }} />
    </span>
  );
}

const MessageTimestamp = memo(function MessageTimestamp({ msg, mine }) {
  return <span className="message-metadata">
    {msg.edited && "Edited · "}{formatTime(msg.timestamp)}{mine && <Ticks msg={msg} />}
  </span>;
});

function MessageBody({ timestamp, children }) {
  return <div className="message-body">
    {children}
    {timestamp && <>
      <wbr />
      <span className="message-metadata-slot" aria-hidden="true">{timestamp}</span>
      <span className="message-metadata-position">{timestamp}</span>
    </>}
  </div>;
}

function MessageSender({ name, id, onOpen }) {
  return <div className="message-sender" style={{ "--sender-color": senderHue(id || name) }}>
    {onOpen ? (
      <button type="button" className="max-w-full truncate hover:underline" onClick={(event) => { event.stopPropagation(); onOpen(); }}>{name}</button>
    ) : name}
  </div>;
}

function TimelineBubbleRow({ message, mine, arrivals, children, className }) {
  const ref = useRef(null);
  const previous = useRef(null);
  useLayoutEffect(() => {
    const row = ref.current;
    const before = previous.current;
    previous.current = { deleted: message.deleted, uploading: message.pendingState === "uploading" };
    if (!before && arrivals.take(message._id, performance.now())) {
      animateInteraction(row.querySelector("[data-message-bubble]"), [
        { opacity: mine ? .62 : .75, translate: mine ? "0 9px" : "0 3px" },
        { opacity: 1, translate: "0 0" },
      ], mine ? motionTiming.send : motionTiming.message);
    } else if (before) {
      if (before.uploading && !message.pendingState) {
        animateInteraction(row.querySelector(".message-file-card, .message-visual"), [{opacity:.8},{opacity:1}], motionTiming.icon);
      }
      if (message.deleted && !before.deleted) animateInteraction(row.querySelector(".message-deleted"), [{ opacity: .35 }, { opacity: 1 }], motionTiming.message);
    }
  }, [arrivals, message._id, message.deleted, message.pendingState, mine]);
  return <div ref={ref} data-message-id={message._id} className={className}>{children}</div>;
}

function Messages({
  privateTextOnly = false,
  encryptedChat,
  privateActions = false,
  onViewingLatest,
  privateAttachment,
  pendingTransfers,
  messages = [],
  lookupMessages = messages,
  arrivalHandler,
  user,
  userId,
  isDirect = false,
  canModerateMessages = false,
  currentRoom,
  loading,
  loadError,
  onRetryLoad,
  onStartEdit,
  onDeleteMessage,
  onReply,
  onReact,
  pendingReactions,
  onRetryMessage,
  onDiscardPending,
  onForwardMessage,
  onCopy,
  onHideMessage,
  profiles = {},
  mentionMembers = [],
  onEnsureProfiles,
  onOpenProfile,
  onSelectionChange,
  selectionActionsRef,
  targetMessageId,
  onTargetReached,
  hasOlder,
  hasNewer,
  loadingPage,
  pageError,
  onLoadOlder,
  onLoadNewer,
  onJumpMissing,
  token,
  search = "",
}) {
  const boxRef = useRef(null);
  const contentRef = useRef(null);
  const noticeRef = useRef(null);
  const listRef = useRef(null);
  const [listOffset, setListOffset] = useState(0);
  const atBottomRef = useRef(true);
  const scrollGeometry = useRef({ height: 0, top: 0, limit: 0 });
  const followingComposer = useRef(false);
  const lastMessageIdRef = useRef(null);
  const stickyTimerRef = useRef(null);
  const onTargetReachedRef = useRef(onTargetReached);
  onTargetReachedRef.current = onTargetReached;
  const pressRef = useRef({ timer: null, fired: false, x: 0, y: 0 });
  const reactionPressRef = useRef({ timer: null, fired: false, x: 0, y: 0 });

  const [atBottom, setAtBottom] = useState(true);
  useEffect(() => {
    onViewingLatest?.(atBottom && !search && !hasNewer);
  },[atBottom,search,hasNewer,onViewingLatest]);
  const [unreadWhileAway, setUnreadWhileAway] = useState(0);
  const [stickyDate, setStickyDate] = useState("");
  const [stickyDateVisible, setStickyDateVisible] = useState(false);
  const [searchIndex, setSearchIndex] = useState(0);
  const [highlightedMessage, setHighlightedMessage] = useState(null);
  const [selected, setSelected] = useState(null);
  const [selectedMessageIds, setSelectedMessageIds] = useState([]);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [gifPreview,setGifPreview] = useState(null);
  const closeGif = useCallback(() => setGifPreview(null),[]);
  const gifMessage = gifPreview && gifPreview.room === currentRoom && messages.find(row =>
    row._id === gifPreview.id && !row.deleted && !row.hidden &&
    (row.privateFile?.id || row.text) === gifPreview.source);
  const gifActions = gifMessage && !gifMessage.pendingState && !privateTextOnly &&
    (!privateActions || gifMessage.authenticated);
  const [recentReactions, setRecentReactions] = useState([]);
  const [pickerTheme, setPickerTheme] = useState("light");
  const [reactionFilter, setReactionFilter] = useState("all");
  const [playingVoice, setPlayingVoice] = useState(null);
  const [focusedKey, setFocusedKey] = useState(null);
  const onVoicePlayback = useCallback((id, active) => {
    setPlayingVoice((previous) => active ? id : previous === id ? null : previous);
  }, []);
  const selectedMessages = useMemo(() => selectedMessageIds.length ? messages.filter((message) => selectedMessageIds.includes(String(message._id))) : [], [messages, selectedMessageIds]);
  useEffect(() => {
    if (!selectedMessages.length) { onSelectionChange?.(null); return undefined; }
    const message = selectedMessages.length === 1 ? selectedMessages[0] : null;
    const mine = message && (message.userId ? String(message.userId) === String(userId) : message.user === user);
    const hasFile = Boolean(message?.attachment?.id || message?.voice?.id || message?.stickerId || message?.media?.kind === "m.sticker");
    onSelectionChange?.({ count: selectedMessages.length, canEdit: Boolean(mine && (!hasFile || (privateActions && captionable(message)))), captionable:privateActions && captionable(message), hasCaption: Boolean(hasFile && message.text), canReply: selectedMessages.length === 1, canStar: true, allMine: selectedMessages.every((item) => item.userId ? String(item.userId) === String(userId) : item.user === user) });
    return undefined;
  }, [selectedMessages, onSelectionChange, userId, user, privateActions]);

  useEffect(() => {
    if (!selectionActionsRef) return undefined;
    const perform = (action) => {
      if (action === "close") { setSelectedMessageIds([]); setSelected(null); return; }
      if (!selectedMessageIds.length) return;
      const targets = messages.filter((message) => selectedMessageIds.includes(String(message._id)) && !message.deleted && !message.pendingState);
      if (!targets.length) { setSelectedMessageIds([]); return; }
      const target = targets[0];
      if (action === "reply" && targets.length === 1) onReply?.(target);
      if (action === "copy") {
        const body = targets.map((item) => `[${formatTime(item.timestamp)}] ${item.user || "Unknown"}: ${(privateActions && captionable(item) ? mediaCaption(item) || messageLabel(item) || item.media?.name : item.text) || (item.attachment?.name ? `📎 ${item.attachment.name}` : item.voice?.id ? "🎤 Voice message" : "")}`).join("\n");
        onCopy?.({ text: body });
      }
      if (action === "copyCaption" && target.text && targets.length === 1) onCopy?.(target, true);
      if (action === "forward") onForwardMessage?.(targets);
      if (action === "edit" && targets.length === 1) {
        const mine = target.userId ? String(target.userId) === String(userId) : target.user === user;
        if (mine && ((privateActions && captionable(target)) || (!target.attachment?.id && !target.voice?.id && !target.stickerId && target.media?.kind !== "m.sticker"))) onStartEdit?.(target);
      }
      if (action === "delete") setDeleteTarget(targets.length === 1 ? target : { bulk: true, messages: targets });
      setSelectedMessageIds([]);
      setSelected(null);
    };
    selectionActionsRef.current = perform;
    return () => { if (selectionActionsRef.current === perform) selectionActionsRef.current = null; };
  }, [selectedMessageIds, messages, userId, user, onReply, onCopy, onForwardMessage, onStartEdit, selectionActionsRef, privateActions]);
  const reactionStorageKey = `whisperRecentReactions:${userId || "guest"}`;
  const reactions = [
    ...recentReactions,
    ...DEFAULT_REACTIONS.filter((emoji) => !recentReactions.includes(emoji)),
  ];

  useEffect(() => {
    try {
      const stored = JSON.parse(
        localStorage.getItem(reactionStorageKey) || "[]",
      );
      setRecentReactions(
        Array.isArray(stored)
          ? [
              ...new Set(
                stored.filter(
                  (emoji) =>
                    typeof emoji === "string" &&
                    emoji.length > 0 &&
                    emoji.length <= 64,
                ),
              ),
            ].slice(0, MAX_RECENT_REACTIONS)
          : [],
      );
    } catch {
      setRecentReactions([]);
    }
  }, [reactionStorageKey]);

  const chooseReaction = (messageId, emoji) => {
    if (!emoji || emoji.length > 64) return;
    const next = [
      emoji,
      ...recentReactions.filter((item) => item !== emoji),
    ].slice(0, MAX_RECENT_REACTIONS);
    setRecentReactions(next);
    try {
      if (!privateActions) localStorage.setItem(reactionStorageKey, JSON.stringify(next));
    } catch {
      /* empty */
    }
    onReact?.(messageId, emoji);
    setSelected(null);
  };
  const needle = search.trim().toLowerCase();
  const visibleMessages = useMemo(() => needle
    ? messages.filter((message) => matchesMessage(message, needle))
    : messages, [messages, needle]);
  const searchResults = needle ? visibleMessages : [];
  const showNotice = Boolean((encryptedChat || privateTextOnly) && !needle && !loading && !loadError && !hasNewer);
  const noticeDay = showNotice ? dayLabel(visibleMessages[0]?.timestamp ?? Date.now()) : "";
  const rowIndices = useMemo(() => {
    const index = new Map();
    visibleMessages.forEach((row, i) => index.set(String(row._id), i));
    return index;
  }, [visibleMessages]);
  const replyIndex = useMemo(() => {
    if (lookupMessages === messages && !needle) return null;
    const index = new Map();
    for (const row of messages) index.set(String(row._id), row);
    if (lookupMessages !== messages) {
      for (const row of lookupMessages) index.set(String(row._id), row);
    }
    return index;
  }, [messages, lookupMessages, needle]);
  const arrivals = useMemo(createArrivalQueue, []);
  useLayoutEffect(() => () => arrivals.clear(), [arrivals, currentRoom]);
  useLayoutEffect(() => {
    if (!arrivalHandler || needle || hasNewer || loadingPage) {
      arrivals.clear();
      return undefined;
    }
    arrivalHandler.current = (room, id) => {
      if (id && room === currentRoom && !needle && !rowIndices.has(String(id)) && atBottomRef.current && motionAllowed())
        arrivals.mark(id, performance.now());
    };
    return () => { arrivalHandler.current = null; };
  }, [arrivalHandler, currentRoom, needle, rowIndices, arrivals, hasNewer, loadingPage]);
  const voiceIndex = playingVoice ? visibleMessages.findIndex((row) => (row.voice?.id || row.privateFile?.id) === playingVoice) : -1;
  const focusIndex = useMemo(() => focusedKey == null ? -1 :
    visibleMessages.findIndex(row => timelineKey(row) === focusedKey), [visibleMessages, focusedKey]);
  const virtualizer = useVirtualizer({
    count: visibleMessages.length,
    getScrollElement: () => boxRef.current,
    getItemKey: useCallback((index) => timelineKey(visibleMessages[index]), [visibleMessages]),
    estimateSize: useCallback((index) => estimateMessageHeight(visibleMessages[index]), [visibleMessages]),
    initialRect: { width: 360, height: 640 },
    // Measure the newest rows on mount, before the first paint.
    initialOffset: list => Math.max(0, list.getTotalSize() - list.options.initialRect.height),
    scrollMargin: listOffset,
    overscan: 8,
    anchorTo: "end",
    followOnAppend: !hasNewer && !needle,
    scrollEndThreshold: 32,
    rangeExtractor: useCallback((range) => [...new Set([
      ...defaultRangeExtractor(range), ...[voiceIndex, focusIndex].filter((index) => index >= 0),
    ])].sort((a, b) => a - b), [voiceIndex, focusIndex]),
  });

  const scrollToEnd = (smooth = true) => {
    const el = boxRef.current;

    if (el) {
      el.scrollTo({
        top: el.scrollHeight,
        behavior: smooth && motionAllowed() ? "smooth" : "auto",
      });
    }
  };

  const onScroll = () => {
    const el = boxRef.current;
    if (!el) return;

    const limit = el.scrollHeight - el.clientHeight;
    const previous = scrollGeometry.current;
    const resized = previous.height !== el.clientHeight || previous.limit !== limit;
    const followedLayout = atBottomRef.current && (followingComposer.current ||
      (resized && (previous.height !== el.clientHeight || el.scrollTop >= previous.top - 1)));
    if (followedLayout && limit - el.scrollTop > 1) el.scrollTop = limit;
    scrollGeometry.current = { height: el.clientHeight, top: el.scrollTop, limit };
    atBottomRef.current = limit - el.scrollTop <= 32;
    setAtBottom(atBottomRef.current);
    if (atBottomRef.current) setUnreadWhileAway(0);
    else {
      const top = el.getBoundingClientRect().top + 48;
      const visible = [...el.querySelectorAll("[data-day-label]")].find((row) => row.getBoundingClientRect().bottom > top);
      if (visible?.dataset.dayLabel) setStickyDate(visible.dataset.dayLabel);
      setStickyDateVisible(true);
      clearTimeout(stickyTimerRef.current);
      stickyTimerRef.current = setTimeout(() => setStickyDateVisible(false), 900);
    }
    clearTimeout(pressRef.current.timer);
    clearTimeout(reactionPressRef.current.timer);
    setSelected((current) =>
      ["picker", "reactionDetails"].includes(current?.mode) ? current : null,
    );
  };

  useEffect(
    () => () => {
      clearTimeout(pressRef.current.timer);
      clearTimeout(reactionPressRef.current.timer);
      clearTimeout(stickyTimerRef.current);
    },
    [],
  );

  useEffect(() => {
    if (!selected) return undefined;
    const close = () => setSelected(null);
    window.__whisperCloseMessageSelection = close;
    const closeOnEscape = (event) => {
      if (event.key === "Escape") setSelected(null);
    };
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      if (window.__whisperCloseMessageSelection === close) delete window.__whisperCloseMessageSelection;
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [selected]);

  useEffect(() => {
    if (selected?.mode !== "reactions") return undefined;
    const closePickerOutside = (event) => {
      if (event.target.closest?.("[data-reaction-picker]")) return;
      setSelected(null);
    };
    document.addEventListener("pointerdown", closePickerOutside, true);
    return () => document.removeEventListener("pointerdown", closePickerOutside, true);
  }, [selected?.mode]);

  useEffect(() => {
    if (!selectedMessageIds.length) return undefined;
    const close = () => { setSelectedMessageIds([]); setSelected(null); };
    window.__whisperCloseMessageSelection = close;
    const closeOnEscape = (event) => { if (event.key === "Escape") close(); };
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      if (window.__whisperCloseMessageSelection === close) delete window.__whisperCloseMessageSelection;
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [selectedMessageIds.length]);

  useEffect(() => {
    if (!deleteTarget) return undefined;
    const close = () => setDeleteTarget(null);
    const onKey = (event) => { if (event.key === "Escape") close(); };
    window.__whisperCloseMessageDelete = close;
    window.addEventListener("keydown", onKey);
    return () => { if (window.__whisperCloseMessageDelete === close) delete window.__whisperCloseMessageDelete; window.removeEventListener("keydown", onKey); };
  }, [deleteTarget]);

  const startPress = (event, msg) => {
    if (
      event.button !== 0 ||
      (event.target.closest("button, a, input, [role='slider']") && !event.target.closest("[data-reply-swipe]"))
    )
      return;
    clearTimeout(pressRef.current.timer);
    pressRef.current.fired = false;
    pressRef.current.x = event.clientX;
    pressRef.current.y = event.clientY;
    const bubble = event.currentTarget;
    pressRef.current.timer = setTimeout(() => {
      if (!bubble.isConnected) return;
      const rect = bubble.getBoundingClientRect();
      animateInteraction(bubble, [{ scale: ".985" }, { scale: "1" }], motionTiming.press);
      pressRef.current.fired = true;
      setSelected({ msg, rect, mode: "reactions" });
      setSelectedMessageIds((previous) => previous.includes(String(msg._id)) ? previous : [...previous, String(msg._id)]);
      tapHaptic();
    }, 550);
  };

  const movePress = (event) => {
    if (
      Math.hypot(
        event.clientX - pressRef.current.x,
        event.clientY - pressRef.current.y,
      ) > (event.pointerType === "touch" ? 18 : 10)
    )
      clearTimeout(pressRef.current.timer);
  };

  const showRemoveReaction = (msg, emoji, element) => {
    setSelected({
      msg,
      emoji,
      rect: element.getBoundingClientRect(),
      mode: "removeReaction",
    });
  };

  const detailMessage =
    selected?.mode === "reactionDetails"
      ? messages.find((message) => message._id === selected.msg._id) ||
        selected.msg
      : null;
  useEffect(() => {
    if (!detailMessage) return;
    onEnsureProfiles?.(
      (detailMessage.reactions || []).flatMap(
        (reaction) => reaction.userIds || [],
      ),
    );
  }, [detailMessage, onEnsureProfiles]);

  const startReactionPress = (event, msg, emoji, reacted) => {
    clearTimeout(reactionPressRef.current.timer);
    reactionPressRef.current = {
      timer: null,
      fired: false,
      x: event.clientX,
      y: event.clientY,
    };
    if (!reacted || event.button !== 0) return;
    const element = event.currentTarget;
    reactionPressRef.current.timer = setTimeout(() => {
      reactionPressRef.current.fired = true;
      showRemoveReaction(msg, emoji, element);
    }, 550);
  };

  useEffect(() => {
    clearTimeout(pressRef.current.timer);
    clearTimeout(reactionPressRef.current.timer);
    setSelected(null);
    setSelectedMessageIds([]);
    setDeleteTarget(null);
  }, [currentRoom]);

  useLayoutEffect(() => {
    atBottomRef.current = true;
    lastMessageIdRef.current = null;
    setPlayingVoice(null);
    setFocusedKey(null);
    setHighlightedMessage(null);
    setAtBottom(true);
    const box = boxRef.current;
    if (box) {
      const limit = Math.max(0, box.scrollHeight - box.clientHeight);
      if (box.scrollTop !== limit) box.scrollTop = limit;
      scrollGeometry.current = { height: box.clientHeight, top: limit, limit };
    }
  }, [currentRoom]);

  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const screen = el.closest(".h-app");
    let frame;
    const release = () => {
      cancelAnimationFrame(frame);
      followingComposer.current = false;
    };
    const follow = () => {
      if (!atBottomRef.current) return;
      cancelAnimationFrame(frame);
      followingComposer.current = true;
      frame = requestAnimationFrame(() => {
        if (atBottomRef.current) el.scrollTop = el.scrollHeight;
        frame = requestAnimationFrame(release);
      });
    };
    screen?.addEventListener("whisper:composer-resize", follow);
    const intent = ["pointerdown", "touchmove", "wheel", "keydown"];
    const interrupt = () => {
      release();
      if (el.scrollHeight - el.clientHeight - el.scrollTop > 1) atBottomRef.current = false;
    };
    intent.forEach(type => el.addEventListener(type, interrupt, { passive: true }));
    const observer = new ResizeObserver(() => {
      if (atBottomRef.current && Math.abs(el.scrollHeight - el.clientHeight - el.scrollTop) > 1) scrollToEnd(false);
    });

    observer.observe(el);
    if (contentRef.current) observer.observe(contentRef.current);
    return () => {
      release();
      observer.disconnect();
      screen?.removeEventListener("whisper:composer-resize", follow);
      intent.forEach(type => el.removeEventListener(type, interrupt));
    };
  }, []);

  const measureList = useCallback(() => {
    const box = boxRef.current;
    const list = listRef.current;
    if (!box || !list) return;
    const next = list.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
    if (atBottomRef.current && box.scrollHeight - box.clientHeight - box.scrollTop > 1) box.scrollTop = box.scrollHeight;
    // Fractional layout rounding must not move the reader on each measurement.
    if (Math.abs(next - listOffset) < 0.5) return;
    if (!atBottomRef.current && box.scrollTop > 0) box.scrollTop += next - listOffset;
    setListOffset(next);
  }, [listOffset]);
  useLayoutEffect(measureList, [currentRoom, loading, hasOlder, hasNewer, pageError, loadError, visibleMessages.length, measureList, noticeDay]);
  useLayoutEffect(() => {
    if (!noticeRef.current || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measureList);
    observer.observe(noticeRef.current);
    return () => observer.disconnect();
  }, [measureList, showNotice]);

  useLayoutEffect(() => {
    const last = visibleMessages.at(-1);
    const lastId = last ? timelineKey(last) : null;
    const previous = lastMessageIdRef.current;
    lastMessageIdRef.current = lastId;
    if (!previous || previous === lastId || needle || atBottomRef.current || hasNewer) return;
    let previousIndex = visibleMessages.length - 2;
    while (previousIndex >= 0 && timelineKey(visibleMessages[previousIndex]) !== previous) previousIndex--;
    if (previousIndex >= 0) {
      const additional = visibleMessages.slice(previousIndex + 1).filter((row) =>
        String(row.userId || row.user) !== String(row.userId ? userId : user)).length;
      if (additional) setUnreadWhileAway((count) => count + additional);
    }
  }, [visibleMessages, user, userId, needle, hasNewer]);

  useEffect(() => { setSearchIndex(0); }, [search, currentRoom]);
  const jumpToMessage = (messageId) => {
    if (!messageId || !boxRef.current) return;
    const index = rowIndices.get(String(messageId));
    if (index === undefined) {
      onJumpMissing?.(messageId);
      return;
    }
    atBottomRef.current = false;
    setAtBottom(false);
    virtualizer.scrollToIndex(index, { align: "center" });
    setHighlightedMessage(String(messageId));
  };
  const moveSearchResult = (direction) => {
    if (!searchResults.length) return;
    const next = (searchIndex + direction + searchResults.length) % searchResults.length;
    setSearchIndex(next);
    jumpToMessage(searchResults[next]._id);
  };

  useLayoutEffect(() => {
    const id = targetMessageId;
    if (!id || !boxRef.current) return;
    const index = rowIndices.get(String(id));
    if (index === undefined) return;
    atBottomRef.current = false;
    setAtBottom(false);
    virtualizer.scrollToIndex(index, { align: "center" });
    if (targetMessageId) {
      setHighlightedMessage(String(targetMessageId));
      onTargetReachedRef.current?.();
    }
  }, [targetMessageId, rowIndices, virtualizer]);
  useEffect(() => {
    if (!highlightedMessage) return undefined;
    const timer = setTimeout(() => setHighlightedMessage(null), 2200);
    return () => clearTimeout(timer);
  }, [highlightedMessage]);

  return (
    <div className="relative flex min-h-0 w-full flex-1 flex-col overflow-hidden bg-[#f2f2f2] dark:bg-coal">
      <div
        ref={boxRef}
        style={{ overflowAnchor: "none" }}
        onScroll={onScroll}
        className="chat-wallpaper scrollbar-hidden min-h-0 w-full flex-1 overflow-y-auto message-timeline py-4 sm:py-5"
      >
        <div ref={contentRef} className="mx-auto w-full max-w-3xl md:max-w-4xl">
          {hasOlder && !loading && <button type="button" disabled={loadingPage} className="mx-auto mb-3 block rounded-full bg-white/95 px-3 py-2 text-xs font-semibold shadow-sm dark:bg-coal-raised" onClick={() => {
            atBottomRef.current = false;
            onLoadOlder();
          }}>{loadingPage ? "Loading…" : search.trim() ? "Load older matches" : "Load older messages"}</button>}
          {hasNewer && !loading && <button type="button" disabled={loadingPage} onClick={onLoadNewer} className="mx-auto mb-3 block rounded-full bg-white/95 px-3 py-2 text-xs font-semibold shadow-sm dark:bg-coal-raised">Load newer messages</button>}
          {pageError && <p role="status" className="mx-auto mb-3 text-center text-xs">{pageError}</p>}
          {loading && visibleMessages.length === 0 && (
            <div className="space-y-4 py-4" aria-busy="true">
              {[65, 42, 75, 50].map((w, i) => (
                <div
                  key={i}
                  className={`flex w-full ${
                    i % 2 ? "justify-end" : "justify-start"
                  }`}
                >
                  <div
                    className="h-14 animate-pulse rounded-2xl bg-fog-200 dark:bg-white/10"
                    style={{ width: `${w}%`, maxWidth: 340 }}
                  />
                </div>
              ))}
            </div>
          )}

          {!loading && loadError && <div role="status" className="mx-auto mb-3 flex max-w-md flex-wrap items-center justify-center gap-2 rounded-xl bg-fog-100 px-3 py-2 text-center text-xs text-ink-600 dark:bg-white/5 dark:text-neutral-300"><span>{loadError}</span><button type="button" onClick={onRetryLoad} className="font-semibold text-iris-600 dark:text-iris-300">Retry</button></div>}

          {showNotice && <div ref={noticeRef}>
            <EncryptionNotice key={currentRoom} chat={encryptedChat} day={noticeDay}/>
          </div>}
          {!showNotice && !loading && !loadError && !hasOlder && !hasNewer && visibleMessages.length === 0 && (
            <p role="status" className="absolute inset-0 grid place-items-center px-4 text-center text-sm text-ink-600 dark:text-neutral-400">
              {search ? "No matching messages" : "No messages yet"}
            </p>
          )}

          <div ref={listRef} className="relative" style={{ height: virtualizer.getTotalSize() }}>
            {virtualizer.getVirtualItems().map((virtualRow) => {
              const i = virtualRow.index;
              const source = visibleMessages[i];
              const change = pendingReactions?.get(source._id);
              const downloading = pendingTransfers?.has(source.privateFile?.id);
              const msg = change ? projectReaction(source, userId, change.value) : source;
              const positioned = (row) => (
                <div key={virtualRow.key} aria-busy={change ? true : undefined} data-index={i} ref={virtualizer.measureElement}
                  className="absolute left-0 top-0 flow-root w-full"
                  onFocusCapture={() => setFocusedKey(virtualRow.key)}
                  onBlurCapture={(event) => {
                    if (!event.currentTarget.contains(event.relatedTarget)) setFocusedKey((key) => key === virtualRow.key ? null : key);
                  }}
                  style={{ transform: `translateY(${virtualRow.start - listOffset}px)` }}>
                  {row}
                </div>
              );
              const mine = msg.userId
                ? String(msg.userId) === String(userId)
                : msg.user === user;
              const privateMedia = msg.privateFile && msg.media;
              const privateVisual = Boolean(privateMedia?.info?.thumbnail_file);
              const privateAudio = privateMedia?.kind === "m.audio" && !msg.pendingState;
              const caption = mediaCaption(msg);
              const quickForward = !msg.deleted && !msg.pendingState && onForwardMessage && (msg.attachment?.id || privateVisual || privateMedia?.kind === "m.file" || /https?:\/\//i.test(msg.text || ""));
              const attachment = msg.attachment?.id ? msg.attachment : null;
              const visualMedia = /^(image|video)\//.test(attachment?.mimeType || "");
              const voice = Boolean(msg.voice?.id);
              const hasReply = Boolean(msg.replyTo?.id);
              const emojiCount = !msg.deleted && !hasReply && !attachment && !voice && !msg.privateFile ? standaloneEmojiCount(msg.text) : 0;
              const bareEmoji = emojiCount === 1 && !msg.forwarded && !msg.pendingError;
              const replyOriginal = hasReply
                ? (replyIndex ? replyIndex.get(String(msg.replyTo.id)) : visibleMessages[rowIndices.get(String(msg.replyTo.id))])
                : null;
              const timestamp = <MessageTimestamp msg={msg} mine={mine} />;

              const prev = visibleMessages[i - 1];

              const date = new Date(msg.timestamp);
              const previousDate = prev && new Date(prev.timestamp);
              const startsDay = !previousDate || date.toDateString() !== previousDate.toDateString();
              const showDay = startsDay && !(i === 0 && showNotice);
              const currentDay = startsDay ? dayLabel(msg.timestamp) : null;

              if (msg.system) return positioned(
                <div key={virtualRow.key} data-message-id={msg._id} className="w-full">
                  {showDay && <div className="my-4 flex w-full items-center gap-3 sm:gap-4"><span className="h-px flex-1 bg-fog-200 dark:bg-white/10" /><span className="shrink-0 rounded-full border border-fog-200 bg-white px-3 py-1 text-[0.6875rem] font-semibold tracking-wide text-ink-600/75 dark:border-white/10 dark:bg-white/[0.07] dark:text-neutral-300/80">{currentDay}</span><span className="h-px flex-1 bg-fog-200 dark:bg-white/10" /></div>}
                  <div className="my-2 flex justify-center px-5"><p className="max-w-full rounded-xl bg-fog-200/70 px-3 py-1.5 text-center text-xs leading-relaxed text-ink-600 dark:bg-white/10 dark:text-neutral-300">{groupActivityText(msg, userId)}</p></div>
                </div>
              );

              const profile = profiles[String(msg.userId)];
              const senderUsername = profile?.username || msg.user;

              const canOpenProfile = Boolean(msg.userId && onOpenProfile);
              const openProfile = () =>
                canOpenProfile && onOpenProfile(msg.userId, { ...profile, id: msg.userId, username: profile?.username || msg.user, displayName: profile?.displayName || msg.user });

              const sameSender = (a, b) => {
                if (!a || !b || a.system || b.system) return false;
                if (a.userId && b.userId) return String(a.userId) === String(b.userId);
                return Boolean(a.user && b.user && a.user === b.user);
              };

              const sameMediaGroupWithPrev = Boolean(prev?.mediaGroupId && msg.mediaGroupId && prev.mediaGroupId === msg.mediaGroupId);
              const groupedWithPrev = sameMediaGroupWithPrev || (
                !showDay &&
                sameSender(prev, msg) &&
                date - previousDate < 5 * 60 * 1000);
              const hasGroupAvatar = !mine && !isDirect;
              const showSenderInsideBubble = hasGroupAvatar && !groupedWithPrev;
              const giphy = !msg.privateFile && !attachment && !voice && isGiphyMedia(msg.text);
              const openGif = (blob,thumbnail,save) => {
                if (selectedMessageIds.length || document.hidden || !blob) return;
                setGifPreview({blob,thumbnail,save,id:msg._id,room:currentRoom,
                  source:msg.privateFile?.id || msg.text,
                  sender:mine ? "You" : profile?.displayName || senderUsername || "GIF"});
              };
              const transparentMedia = !msg.deleted && (msg.stickerId || giphy || attachment?.mimeType === "image/gif" || privateMedia?.kind === "m.sticker" ||
                (privateMedia?.kind === "m.image" && privateMedia.info?.mimetype === "image/gif"));
              const sender = showSenderInsideBubble && <MessageSender id={msg.userId} name={senderUsername} onOpen={canOpenProfile ? openProfile : undefined} />;
              const bubbleClass = `message-bubble ${mine ? "message-bubble--out" : "message-bubble--in"}`;
              const sizeVariant = visualMedia || privateVisual ? "message-bubble--media" : voice || privateAudio ? "message-bubble--voice" : attachment || privateMedia ? "message-bubble--file" : "";
              const activeReactions = (msg.reactions || []).filter(
                (reaction) => reaction.userIds?.length,
              );
              const ownReaction = activeReactions.find((reaction) =>
                reaction.userIds.some((id) => String(id) === String(userId)),
              );
              const reactionCount = activeReactions.reduce(
                (total, reaction) => total + reaction.userIds.length,
                0,
              );

              return positioned(
                <TimelineBubbleRow
                  message={msg} mine={mine} arrivals={arrivals}
                  className={`w-full rounded-xl transition-colors duration-500 ${highlightedMessage === String(msg._id) ? "bg-iris-500/15" : ""}`}
                >
                  {showDay && (
                    <div className="my-4 flex w-full items-center gap-3 sm:gap-4">
                      <span className="h-px flex-1 bg-fog-200 dark:bg-white/10" />

                      <span className="shrink-0 rounded-full border border-fog-200 bg-white px-3 py-1 text-[0.6875rem] font-semibold tracking-wide text-ink-600/75 dark:border-white/10 dark:bg-white/[0.07] dark:text-neutral-300/80">
                        {currentDay}
                      </span>

                      <span className="h-px flex-1 bg-fog-200 dark:bg-white/10" />
                    </div>
                  )}

                  <div
                    data-day-label={currentDay}
                    onClick={(event) => {
                      const id = String(msg._id);
                      if (msg.deleted || msg.pendingState || event.target.closest?.("[data-message-bubble]") || !selectedMessageIds.length) return;
                      setSelectedMessageIds((previous) => previous.includes(id)
                        ? previous.filter((selectedId) => selectedId !== id)
                        : [...previous, id]);
                      setSelected(null);
                    }}
                    className={`motion-selection group flex w-full items-start gap-1.5 ${
                      mine ? "justify-end" : "justify-start"
                    } ${selectedMessageIds.includes(String(msg._id)) ? "message-row--selected" : ""} ${startsDay ? "" : groupedWithPrev ? "message-row--grouped" : "message-row--spaced"}`}
                  >
                    {hasGroupAvatar && (
                      <div className="w-[28px] shrink-0">
                        {!groupedWithPrev && (
                          <button
                            type="button"
                            onClick={openProfile}
                            disabled={!canOpenProfile}
                            aria-label={`View ${senderUsername}'s profile`}
                            className="rounded-full transition enabled:active:scale-95 disabled:cursor-default"
                          >
                            <Avatar
                              name={profile?.username || msg.user}
                              avatar={profile?.avatar}
                              size={28}
                            />
                          </button>
                        )}
                      </div>
                    )}

                    <div
                      style={{ "--message-gutter": `${(hasGroupAvatar ? 34 : 0) + (quickForward ? 50 : 0)}px` }}
                      className={`message-column ${activeReactions.length && !msg.deleted ? "message-column--reacted" : ""} ${mine ? "items-end" : "items-start"}`}
                    >
                      {msg.deleted ? (
                        <div data-message-bubble="true" className={bubbleClass}>
                          {sender}
                          <MessageBody timestamp={timestamp}>
                            <span className="message-deleted"><MdBlock size={15} aria-hidden="true" />{deletedMessageLabel(msg, userId, mine)}</span>
                          </MessageBody>
                        </div>
                      ) : (
                        <SwipeToReply disabled={Boolean((privateTextOnly && (!onReply || !msg.authenticated)) || msg.pendingState || selectedMessageIds.length)} onReply={() => onReply?.(msg)} onSwipeStart={() => clearTimeout(pressRef.current.timer)} canReply={() => !pressRef.current.fired}>
                        <div
                          role={privateTextOnly ? undefined : "button"}
                          data-message-bubble="true"
                          tabIndex={privateTextOnly ? undefined : 0}
                          onClickCapture={(event) => {
                            if (privateActions && event.target.closest("button:not([data-reply-swipe])")) { pressRef.current.fired = false; return; }
                            if (pressRef.current.fired) { event.preventDefault(); event.stopPropagation(); pressRef.current.fired = false; }
                          }}
                          onKeyDown={(e) => {
                            if (privateTextOnly) return;
                            if (e.target !== e.currentTarget) return;
                            if (msg.pendingState) {
                              if (
                                (e.key === "Enter" || e.key === " ") &&
                                msg.pendingState === "failed"
                              ) {
                                e.preventDefault();
                                onRetryMessage?.(msg);
                              }
                              return;
                            }
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              setSelectedMessageIds((previous) => previous.includes(String(msg._id)) ? previous.filter((id) => id !== String(msg._id)) : [...previous, String(msg._id)]);
                            }
                            if (
                              e.key === "ContextMenu" ||
                              (e.shiftKey && e.key === "F10")
                            ) {
                              e.preventDefault();
                              setSelectedMessageIds((previous) => previous.includes(String(msg._id)) ? previous : [...previous, String(msg._id)]);
                            }
                          }}
                          onPointerDown={(e) => {
                            if (!privateTextOnly && !msg.pendingState) startPress(e, msg);
                          }}
                          onPointerMove={movePress}
                          onPointerUp={() =>
                            clearTimeout(pressRef.current.timer)
                          }
                          onPointerCancel={() =>
                            clearTimeout(pressRef.current.timer)
                          }
                          onContextMenu={(e) => {
                            if (e.target.closest("button, a, input, [role='slider']") && !e.target.closest("[data-reply-swipe]"))
                              return;
                            e.preventDefault();
                            if (msg.pendingState) return;
                            if (privateTextOnly) {
                              if (msg.authenticated) onReply?.(msg);
                              return;
                            }
                            clearTimeout(pressRef.current.timer);
                            pressRef.current.fired = true;
                            setSelected({ msg, rect: e.currentTarget.getBoundingClientRect(), mode: "reactions" });
                            setSelectedMessageIds((previous) => previous.includes(String(msg._id)) ? previous : [...previous, String(msg._id)]);
                          }}
                          onClick={() => {
                            if (msg.pendingState) {
                              if (msg.pendingState === "failed")
                                onRetryMessage?.(msg);
                              return;
                            }
                            if (selectedMessageIds.length) {
                              setSelectedMessageIds((previous) => previous.includes(String(msg._id)) ? previous.filter((id) => id !== String(msg._id)) : [...previous, String(msg._id)]);
                              setSelected(null);
                              return;
                            }
                            if (pressRef.current.fired) {
                              pressRef.current.fired = false;
                              return;
                            }
                          }}
                          title={privateTextOnly ? undefined : "Hold to react and select messages"}
                          className={`${bubbleClass} ${sizeVariant} ${hasReply ? "message-bubble--reply" : ""} ${transparentMedia ? "message-bubble--bare message-bubble--transparent" : bareEmoji ? "message-bubble--bare" : ""} ${selectedMessageIds.includes(String(msg._id)) ? "message-bubble--selected" : ""}`}
                        >
                          {sender}
                          {msg.forwarded && (
                            <div className="message-forwarded">
                              <GoShareAndroid aria-hidden="true" size={13} />
                              Forwarded
                            </div>
                          )}
                          {msg.pendingState === "failed" && (
                            <span className="message-upload flex flex-wrap items-center gap-2 text-xs font-semibold">
                              {msg.pendingError || "This action couldn’t be completed."}
                              {onRetryMessage && <button type="button" className="underline" onClick={(event) => { event.stopPropagation(); onRetryMessage(msg); }}>Retry</button>}
                              {onDiscardPending && <button type="button" className="underline" onClick={(event) => { event.stopPropagation(); onDiscardPending(msg); }}>Dismiss</button>}
                            </span>
                          )}
                          {msg.pendingState === "uploading" && <span className="message-upload relative block text-xs tabular-nums" role="status">
                            {msg.uploadProgress === 100 ? "Confirming…" : `Uploading${msg.uploadProgress == null ? "…" : ` ${msg.uploadProgress}%`}`}
                            {Number.isFinite(msg.uploadProgress) && <span aria-hidden="true" className="transfer-progress"
                              style={{ transform: `scaleX(${Math.min(100,Math.max(0,msg.uploadProgress))/100})` }}/>}
                          </span>}

                          {msg.replyTo?.id && (
                            <ReplyPreview reply={msg.replyTo} original={replyOriginal} accountId={userId} mine={mine} onJump={() => jumpToMessage(msg.replyTo.id)} />
                          )}

                          {msg.stickerId ? (
                            <div className="message-single-emoji">
                              <div className="grid aspect-square w-[var(--ui-sticker)] max-w-full place-items-center">
                                <StickerArt key={msg.stickerId} id={msg.stickerId} />
                              </div>
                              {!caption && <div className="message-emoji-pill">{timestamp}</div>}
                              {caption && <MessageBody timestamp={timestamp}><MessageText text={caption} mine={mine} highlight={search}/></MessageBody>}
                            </div>
                          ) : giphy ? (
                            <>
                              <GifMessage key={msg.text} row={msg} timestamp={caption ? null : timestamp} onPreview={openGif}/>
                              {caption && <MessageBody timestamp={timestamp}><MessageText text={caption} mine={mine} highlight={search}/></MessageBody>}
                            </>
                          ) : (privateTextOnly || privateActions) && msg.privateFile ? (
                            <>
                              {privateAttachment?.({row:msg,downloading,mine,avatar:profile?.avatar,onPlaybackChange:onVoicePlayback,onGifPreview:openGif,
                                timestamp:(privateAudio || privateVisual) && !caption ? timestamp : null})}
                              {caption && <MessageBody timestamp={privateVisual || privateAudio ? timestamp : null}>
                                <MessageText text={caption} mine={mine} highlight={search} />
                              </MessageBody>}
                              {!privateVisual && !privateAudio && <div className="message-file-footer">{timestamp}</div>}
                            </>
                          ) : attachment ? (
                            <>
                              <AttachmentMessage
                                attachment={attachment}
                                token={token}
                                accountId={userId}
                                mine={mine}
                                timeline
                                imageOverlay={visualMedia && !msg.text ? timestamp : null}
                                onForward={() => onForwardMessage?.(msg)}
                                onCopy={() => onCopy(msg)}
                                onRequestDelete={() => setDeleteTarget(msg)}
                              />
                              {msg.text && <MessageBody timestamp={visualMedia ? timestamp : null}>
                                <MessageText text={msg.text} mine={mine} mentionMembers={mentionMembers} onMention={onOpenProfile} highlight={search} />
                              </MessageBody>}
                              {!visualMedia && <div className="message-file-footer">{timestamp}</div>}
                            </>
                          ) : voice ? (
                            <VoiceMessage
                              id={msg.voice.id}
                              onPlaybackChange={onVoicePlayback}
                              duration={msg.voice.duration}
                              token={token}
                              accountId={userId}
                              mine={mine}
                              avatar={profile?.avatar}
                              metadata={timestamp}
                            />
                          ) : bareEmoji ? (
                            <div className="message-single-emoji">
                              <span>{msg.text.trim()}</span>
                              <div className="message-emoji-pill">{timestamp}</div>
                            </div>
                          ) : (
                            <MessageBody timestamp={timestamp}>
                              <MessageText text={msg.text} mine={mine} preview mentionMembers={mentionMembers} onMention={onOpenProfile} highlight={search} emojiCount={emojiCount} />
                            </MessageBody>
                          )}
                        </div>
                        </SwipeToReply>
                      )}
                      <AnimatePresence initial={false}>{!msg.deleted && activeReactions.length > 0 && (
                        <MotionPanel as="button" fromScale={.9} duration={motionTiming.reaction / 1000}
                          type="button"
                          aria-label={`View message reactions${!isDirect ? `, ${reactionCount} total` : ""}`}
                          aria-haspopup="dialog"
                          onPointerDown={(event) =>
                            startReactionPress(
                              event,
                              msg,
                              ownReaction?.emoji,
                              Boolean(ownReaction),
                            )
                          }
                          onPointerMove={(event) => {
                            if (
                              Math.hypot(
                                event.clientX - reactionPressRef.current.x,
                                event.clientY - reactionPressRef.current.y,
                              ) > 10
                            )
                              clearTimeout(reactionPressRef.current.timer);
                          }}
                          onPointerUp={() =>
                            clearTimeout(reactionPressRef.current.timer)
                          }
                          onPointerCancel={() =>
                            clearTimeout(reactionPressRef.current.timer)
                          }
                          onContextMenu={(event) => {
                            if (ownReaction) {
                              event.preventDefault();
                              clearTimeout(reactionPressRef.current.timer);
                              reactionPressRef.current.fired = true;
                              showRemoveReaction(
                                msg,
                                ownReaction.emoji,
                                event.currentTarget,
                              );
                            }
                          }}
                          onClick={(event) => {
                            if (reactionPressRef.current.fired) {
                              reactionPressRef.current.fired = false;
                              return;
                            }
                            setReactionFilter("all");
                            setSelected({
                              msg,
                              rect: event.currentTarget.getBoundingClientRect(),
                              mode: "reactionDetails",
                            });
                          }}
                          className={`message-reactions ${mine ? "right-1" : "left-1"}`}
                        >
                          <AnimatePresence initial={false}>
                            {activeReactions.slice(0, 3).map((reaction) => (
                              <MotionPanel as="span" key={reaction.emoji} fromScale={.78}
                                duration={motionTiming.reaction / 1000} className="text-xs leading-none">{reaction.emoji}</MotionPanel>
                            ))}
                          </AnimatePresence>
                          {reactionCount > 1 && (
                            <span className="ml-1 text-xs text-ink-600 dark:text-neutral-300">
                              {reactionCount}
                            </span>
                          )}
                        </MotionPanel>
                      )}</AnimatePresence>
                      {quickForward && (
                        <button type="button" aria-label="Forward message" title="Forward" onClick={(event) => { event.stopPropagation(); onForwardMessage(msg); }} className={`ui-action absolute top-1/2 z-10 grid h-[48px] w-[48px] -translate-y-1/2 place-items-center rounded-full bg-fog-100 text-ink-600 dark:bg-coal-raised dark:text-neutral-200 ${mine ? "-left-[50px]" : "-right-[50px]"}`}>
                          <GoShareAndroid size={19} />
                        </button>
                      )}
                    </div>
                  </div>
                </TimelineBubbleRow>
              );
            })}
          </div>
        </div>
      </div>

      {search.trim() && <div className="pointer-events-auto absolute right-3 top-3 z-10 flex items-center gap-1 rounded-full border border-fog-200 bg-white/95 px-2 py-1 text-xs shadow-sm backdrop-blur dark:border-white/10 dark:bg-coal-raised/95"><span className="min-w-8 text-center font-medium tabular-nums">{searchResults.length ? `${searchIndex + 1}/${searchResults.length}` : "0/0"}</span><button type="button" disabled={!searchResults.length} onClick={() => moveSearchResult(-1)} aria-label="Previous match" className="grid h-7 w-7 place-items-center rounded-full hover:bg-fog-100 disabled:opacity-40 dark:hover:bg-white/10"><FiChevronUp size={16} /></button><button type="button" disabled={!searchResults.length} onClick={() => moveSearchResult(1)} aria-label="Next match" className="grid h-7 w-7 place-items-center rounded-full hover:bg-fog-100 disabled:opacity-40 dark:hover:bg-white/10"><FiChevronDown size={16} /></button></div>}
      {stickyDate && <div className={`pointer-events-none absolute left-1/2 top-2 z-[5] -translate-x-1/2 rounded-full border border-fog-200 bg-white/90 px-3 py-1 text-[0.6875rem] font-semibold text-ink-600 shadow-sm backdrop-blur transition-opacity duration-300 dark:border-white/10 dark:bg-coal-raised/90 dark:text-neutral-200 ${stickyDateVisible ? "opacity-100" : "opacity-0"}`}>{stickyDate}</div>}

      <button
          data-visible={!atBottom} aria-hidden={atBottom} tabIndex={atBottom ? -1 : 0} disabled={atBottom}
          type="button"
          onClick={() => { setUnreadWhileAway(0); scrollToEnd(); }}
          aria-label="Jump to latest message"
          className="motion-latest absolute bottom-5 left-1/2 z-10 flex -translate-x-1/2 items-center gap-2 rounded-full border border-fog-200 bg-white px-4 py-2 text-xs font-bold text-ink-700 transition hover:-translate-y-1 dark:border-white/10 dark:bg-coal-raised dark:text-white"
        >
          <FiArrowDown size={15} />
          {unreadWhileAway ? `${unreadWhileAway} new` : "Latest messages"}
        </button>

      {gifPreview && <GifPreview preview={gifPreview} message={gifMessage} onClose={closeGif}
        onForward={gifActions && onForwardMessage && (() => onForwardMessage(gifMessage))}
        onReply={gifActions && onReply && (() => onReply(gifMessage))}
        onReact={gifActions && onReact && (emoji => chooseReaction(gifMessage._id,emoji))}
        onMore={() => setSelected({msg:gifMessage,rect:gifPreview.thumbnail.getBoundingClientRect(),mode:"picker"})}
      />}
      <AnimatePresence initial={false}>{selected &&
        (() => {
          const { msg: target, rect, mode } = selected;
          const detailReactions = (detailMessage?.reactions || []).filter(
            (reaction) => reaction.userIds?.length,
          );
          const detailRows = detailReactions.flatMap((reaction) =>
            reaction.userIds.map((id) => ({
              id: String(id),
              emoji: reaction.emoji,
            })),
          );
          const below = rect.top < 140;
          const top = Math.max(
            8,
            Math.min(
              window.innerHeight - 60,
              below ? rect.bottom + 8 : rect.top - 56,
            ),
          );
          const menuWidth =
            mode === "reactions"
              ? Math.min(
                  320,
                  window.innerWidth - 16,
                  reactions.length * 46 + 56,
                )
              : mode === "removeReaction"
                ? 160
                : 167;
          const right = Math.max(
            8,
            Math.min(
              window.innerWidth - menuWidth - 8,
              window.innerWidth - rect.right,
            ),
          );

          return (
            <MotionPanel duration={motionTiming.reaction / 1000} fromScale={1}
              className={`fixed inset-0 z-50 ${mode === "reactions" ? "pointer-events-none" : ""}`}
              role="dialog"
              aria-modal={mode === "reactionDetails" || mode === "picker" ? "true" : undefined}
              aria-label={
                mode === "picker"
                  ? "Choose a reaction"
                  : mode === "reactionDetails"
                    ? "Message reactions"
                    : mode === "reactions"
                      ? "React to message"
                      : mode === "removeReaction"
                        ? "Reaction options"
                        : "Message actions"
              }
              onKeyDown={(e) => {
                if (e.key === "Escape") setSelected(null);
              }}
              onPointerDown={(e) => {
                if (e.target === e.currentTarget) {
                  reactionPressRef.current.fired = false;
                  setSelected(null);
                }
              }}
              onMouseDown={(e) => {
                if (e.target === e.currentTarget) setSelected(null);
              }}
            >
              {mode === "reactionDetails" ? (
                <div className="absolute bottom-[max(1rem,var(--safe-bottom))] left-1/2 flex max-h-[min(70dvh,480px)] w-[min(380px,calc(100vw-2rem))] -translate-x-1/2 flex-col overflow-hidden rounded-2xl bg-white text-ink-900 shadow-2xl dark:bg-coal-raised dark:text-white">
                  <div className="flex items-center justify-between px-4 py-3">
                    <h2 className="font-semibold">Reactions</h2>
                    <button
                      type="button"
                      aria-label="Close reactions"
                      onClick={() => setSelected(null)}
                      className="rounded-full p-2 hover:bg-fog-100 dark:hover:bg-white/10"
                    >
                      <FiX size={18} />
                    </button>
                  </div>
                  {!isDirect && detailReactions.length > 1 && (
                    <div className="reaction-scroll flex shrink-0 gap-2 overflow-x-auto border-b border-fog-200 px-4 pb-2 dark:border-white/10">
                      <button
                        type="button"
                        aria-pressed={reactionFilter === "all"}
                        onClick={() => setReactionFilter("all")}
                        className={`shrink-0 rounded-full px-3 py-1.5 text-sm ${reactionFilter === "all" ? "bg-iris-100 font-semibold text-iris-700 dark:bg-white/15 dark:text-white" : "text-ink-600 dark:text-neutral-300"}`}
                      >
                        All {detailRows.length}
                      </button>
                      {detailReactions.map((reaction) => (
                        <button
                          key={reaction.emoji}
                          type="button"
                          aria-pressed={reactionFilter === reaction.emoji}
                          onClick={() => setReactionFilter(reaction.emoji)}
                          className={`shrink-0 rounded-full px-3 py-1.5 text-sm ${reactionFilter === reaction.emoji ? "bg-iris-100 dark:bg-white/15" : ""}`}
                        >
                          {reaction.emoji} {reaction.userIds.length}
                        </button>
                      ))}
                    </div>
                  )}
                  <div className="scroll-thin min-h-0 overflow-y-auto p-2">
                    {detailRows
                      .filter(
                        (row) =>
                          reactionFilter === "all" ||
                          reactionFilter === row.emoji,
                      )
                      .map((row) => {
                        const own = row.id === String(userId);
                        const profile = profiles[row.id];
                        const name = own
                          ? "You"
                          : profile?.displayName ||
                            profile?.username ||
                            "Whisper user";
                        const contents = (
                          <>
                            <Avatar avatar={profile?.avatar} size={40} />
                            <span className="min-w-0 flex-1 text-left">
                              <span className="block truncate font-semibold">
                                {name}
                              </span>
                              {own && (
                                <span className="block text-xs text-ink-600 dark:text-neutral-300">
                                  Tap to remove
                                </span>
                              )}
                            </span>
                            <span className="text-xl">{row.emoji}</span>
                          </>
                        );
                        return own ? (
                          <button
                            key={`${row.id}:${row.emoji}`}
                            type="button"
                            onClick={() => {
                              onReact?.(target._id, row.emoji, "remove");
                              setSelected(null);
                            }}
                            className="flex w-full items-center gap-3 rounded-xl px-3 py-2 hover:bg-fog-100 dark:hover:bg-white/10"
                          >
                            {contents}
                          </button>
                        ) : (
                          <div
                            key={`${row.id}:${row.emoji}`}
                            className="flex items-center gap-3 px-3 py-2"
                          >
                            {contents}
                          </div>
                        );
                      })}
                    {!detailRows.length && (
                      <p className="px-3 py-4 text-sm text-ink-600 dark:text-neutral-300">
                        No reactions yet.
                      </p>
                    )}
                  </div>
                </div>
              ) : mode === "picker" ? (
                <div className="absolute bottom-[max(1rem,var(--safe-bottom))] left-1/2 w-[min(350px,calc(100vw-2rem))] -translate-x-1/2 overflow-hidden rounded-2xl bg-white shadow-2xl dark:bg-coal-raised">
                  <div className="flex items-center justify-between px-4 py-2">
                    <span className="text-sm font-semibold">
                      Choose a reaction
                    </span>
                    <button
                      type="button"
                      aria-label="Close emoji picker"
                      onClick={() =>
                        setSelected({ ...selected, mode: "reactions" })
                      }
                      className="rounded-full p-2 hover:bg-fog-100 dark:hover:bg-white/10"
                    >
                      <FiX size={18} />
                    </button>
                  </div>
                  <Suspense
                    fallback={<div className="h-72" aria-busy="true" />}
                  >
                    <EmojiPicker
                      onEmojiClick={({ emoji }) =>
                        chooseReaction(target._id, emoji)
                      }
                      autoFocusSearch={false}
                      theme={pickerTheme}
                      emojiStyle="native"
                      width="100%"
                      height={Math.min(
                        350,
                        Math.max(200, window.innerHeight - 150),
                      )}
                      lazyLoadEmojis
                      previewConfig={{ showPreview: false }}
                    />
                  </Suspense>
                </div>
              ) : (
                <div
                  data-reaction-picker={mode === "reactions" ? "true" : undefined}
                  className="pointer-events-auto absolute flex max-w-[calc(100vw-1rem)] items-center overflow-hidden rounded-full bg-white/95 p-1 text-ink-900 ring-1 ring-fog-200 backdrop-blur transition-colors duration-300 dark:bg-coal-raised/95 dark:text-white dark:ring-white/10"
                  style={{
                    top,
                    ...(mode === "reactions" ? { left: Math.max(8, Math.min(window.innerWidth - menuWidth - 8, rect.left)) } : { right }),
                    ...(mode === "reactions" ? { width: menuWidth } : {}),
                  }}
                >
                  {mode === "removeReaction" ? (
                    <button
                      type="button"
                      onClick={() => {
                        onReact?.(target._id, selected.emoji, "remove");
                        setSelected(null);
                      }}
                      className="flex min-h-10 items-center gap-2 rounded-full px-3 text-sm font-semibold text-red-600 hover:bg-red-500/10 dark:text-red-400"
                    >
                      <FiTrash2 size={16} />
                      Remove reaction
                    </button>
                  ) : mode === "reactions" ? (
                    <>
                      <div
                        className="reaction-scroll flex min-w-0 flex-1 snap-x snap-proximity items-center gap-0.5 overflow-x-auto px-1"
                        aria-label="Recent reactions"
                      >
                        {reactions.map((emoji) => (
                          <button
                            key={emoji}
                            type="button"
                            aria-label={`React ${emoji}`}
                            onClick={() => chooseReaction(target._id, emoji)}
                            className="grid h-11 w-11 shrink-0 snap-start place-items-center rounded-full text-xl transition hover:bg-fog-100 active:scale-95 dark:hover:bg-white/10"
                          >
                            {emoji}
                          </button>
                        ))}
                      </div>
                      <span
                        aria-hidden="true"
                        className="mx-1 h-6 w-px shrink-0 bg-fog-200 dark:bg-white/15"
                      />
                      <button
                        type="button"
                        aria-label="Choose another emoji"
                        title="Choose another emoji"
                        onClick={() => {
                          setPickerTheme(
                            document.documentElement.classList.contains("dark")
                              ? "dark"
                              : "light",
                          );
                          setSelected({ ...selected, mode: "picker" });
                        }}
                        className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-ink-700 hover:bg-fog-100 active:scale-95 dark:text-white dark:hover:bg-white/10"
                      >
                        <FiPlus size={20} />
                      </button>
                    </>
                  ) : null}
                </div>
              )}
            </MotionPanel>
          );
        })()}</AnimatePresence>
      <AnimatePresence>{deleteTarget && <MotionPanel fromScale={1} role="dialog" aria-modal="true" aria-labelledby="delete-message-title" className="fixed inset-0 z-[100] flex items-end justify-center bg-black/55 dialog-inset sm:items-center" onPointerDown={(event) => { if (event.target === event.currentTarget) setDeleteTarget(null); }}>
        <section className="motion-dialog max-h-full w-full max-w-sm overflow-y-auto rounded-3xl bg-white p-4 shadow-2xl sm:p-6 dark:bg-coal-raised"><h2 id="delete-message-title" className="text-lg font-bold">Delete {deleteTarget.bulk ? `${deleteTarget.messages.length} messages` : "message"}?</h2><p className="mt-2 text-sm text-ink-600 dark:text-neutral-300">Choose who these messages are deleted for.</p><div className="mt-4 space-y-2">
          <button type="button" onClick={() => { (deleteTarget.bulk ? deleteTarget.messages : [deleteTarget]).forEach((message) => onHideMessage?.(message)); setDeleteTarget(null); }} className="w-full rounded-xl border border-fog-200 px-4 py-3 text-left text-sm font-semibold hover:bg-fog-100 dark:border-white/10 dark:hover:bg-white/10">Delete for me</button>
          {(canModerateMessages || (!deleteTarget.bulk ? deleteTarget.userId && String(deleteTarget.userId) === String(userId) : deleteTarget.messages.every((message) => message.userId && String(message.userId) === String(userId)))) && <button type="button" onClick={() => { (deleteTarget.bulk ? deleteTarget.messages : [deleteTarget]).forEach((message) => onDeleteMessage(message._id)); setDeleteTarget(null); }} className="w-full rounded-xl bg-red-600 px-4 py-3 text-left text-sm font-semibold text-white hover:bg-red-700">Delete for everyone</button>}
          <button type="button" onClick={() => setDeleteTarget(null)} className="w-full rounded-xl px-4 py-3 text-left text-sm font-semibold text-ink-600 hover:bg-fog-100 dark:text-neutral-300 dark:hover:bg-white/10">Cancel</button>
        </div></section>
      </MotionPanel>}</AnimatePresence>
    </div>
  );
}

export default Messages;
