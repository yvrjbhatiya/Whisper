import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { Haptics, ImpactStyle } from "@capacitor/haptics";
import {
  FiArrowDown,
  FiTrash2,
  FiCheck,
  FiX,
  FiPlus,
  FiClock,
  FiChevronUp,
  FiChevronDown,
} from "react-icons/fi";
import { GoShareAndroid } from "react-icons/go";
import Avatar from "./Avatar";
import VoiceMessage from "./VoiceMessage";
import AttachmentMessage from "./AttachmentMessage";
import MessageText from "./MessageText";
import ReplyPreview from "./ReplyPreview";
import SwipeToReply from "./SwipeToReply";
import { colorFor, formatTime, dayLabel } from "../lib/config";
import { groupActivityText } from "../lib/groupActivity";

const EmojiPicker = lazy(() => import("emoji-picker-react"));
const DEFAULT_REACTIONS = ["👍", "❤️", "😂", "😮", "😢", "🙏"];
const MAX_RECENT_REACTIONS = 30;

const hasOther = (list, senderId) =>
  (list || []).some((id) => String(id) !== String(senderId));

function Ticks({ msg }) {
  if (msg.pendingState)
    return (
      <FiClock
        size={12}
        aria-label={msg.pendingState === "failed" ? "Not confirmed" : "Sending"}
      />
    );
  const read = hasOther(msg.readBy, msg.userId);
  const delivered = read || hasOther(msg.deliveredTo, msg.userId);
  const label = read ? "Read" : delivered ? "Delivered" : "Sent";
  const color = read ? "text-iris-300" : "text-white/80";

  return (
    <span
      className="inline-flex shrink-0 items-center"
      aria-label={label}
      title={label}
    >
      <FiCheck size={13} strokeWidth={3} className={color} />
      {delivered && (
        <FiCheck size={13} strokeWidth={3} className={`-ml-2 ${color}`} />
      )}
    </span>
  );
}

function Messages({
  messages = [],
  user,
  userId,
  isDirect = false,
  currentRoom,
  loading,
  loadError,
  onRetryLoad,
  onStartEdit,
  onDeleteMessage,
  onReply,
  onReact,
  onRetryMessage,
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
  token,
  search = "",
}) {
  const boxRef = useRef(null);
  const contentRef = useRef(null);
  const atBottomRef = useRef(true);
  const lastMessageIdRef = useRef(null);
  const searchAnchorRef = useRef(null);
  const stickyTimerRef = useRef(null);
  const onTargetReachedRef = useRef(onTargetReached);
  onTargetReachedRef.current = onTargetReached;
  const pressRef = useRef({ timer: null, fired: false, x: 0, y: 0 });
  const reactionPressRef = useRef({ timer: null, fired: false, x: 0, y: 0 });

  const [atBottom, setAtBottom] = useState(true);
  const [unreadWhileAway, setUnreadWhileAway] = useState(0);
  const [stickyDate, setStickyDate] = useState("");
  const [stickyDateVisible, setStickyDateVisible] = useState(false);
  const [searchIndex, setSearchIndex] = useState(0);
  const [highlightedMessage, setHighlightedMessage] = useState(null);
  const [selected, setSelected] = useState(null);
  const [selectedMessageIds, setSelectedMessageIds] = useState([]);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [recentReactions, setRecentReactions] = useState([]);
  const [pickerTheme, setPickerTheme] = useState("light");
  const [reactionFilter, setReactionFilter] = useState("all");
  const selectedMessages = useMemo(() => messages.filter((message) => selectedMessageIds.includes(String(message._id))), [messages, selectedMessageIds]);
  useEffect(() => {
    if (!selectedMessages.length) { onSelectionChange?.(null); return undefined; }
    const message = selectedMessages.length === 1 ? selectedMessages[0] : null;
    const mine = message && (message.userId ? String(message.userId) === String(userId) : message.user === user);
    const hasFile = Boolean(message?.attachment?.id || message?.voice?.id);
    onSelectionChange?.({ count: selectedMessages.length, canEdit: Boolean(mine && !hasFile), hasCaption: Boolean(hasFile && message.text), canReply: selectedMessages.length === 1, canStar: true, allMine: selectedMessages.every((item) => item.userId ? String(item.userId) === String(userId) : item.user === user) });
    return undefined;
  }, [selectedMessages, onSelectionChange, userId, user]);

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
        const body = targets.map((item) => `[${formatTime(item.timestamp)}] ${item.user || "Unknown"}: ${item.text || (item.attachment?.name ? `📎 ${item.attachment.name}` : item.voice?.id ? "🎤 Voice message" : "")}`).join("\n");
        onCopy?.({ text: body });
      }
      if (action === "copyCaption" && target.text && targets.length === 1) onCopy?.(target, true);
      if (action === "forward") onForwardMessage?.(targets);
      if (action === "edit" && targets.length === 1) {
        const mine = target.userId ? String(target.userId) === String(userId) : target.user === user;
        if (mine && !target.attachment?.id && !target.voice?.id) onStartEdit?.(target);
      }
      if (action === "delete") setDeleteTarget(targets.length === 1 ? target : { bulk: true, messages: targets });
      setSelectedMessageIds([]);
      setSelected(null);
    };
    selectionActionsRef.current = perform;
    return () => { if (selectionActionsRef.current === perform) selectionActionsRef.current = null; };
  }, [selectedMessageIds, messages, userId, user, onReply, onCopy, onForwardMessage, onStartEdit, selectionActionsRef]);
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
      localStorage.setItem(reactionStorageKey, JSON.stringify(next));
    } catch {
      /* Saving recent reactions is optional. */
    }
    onReact?.(messageId, emoji);
    setSelected(null);
  };
  const visibleMessages = search.trim()
    ? messages.filter((message) =>
        `${message.user || ""} ${message.text || ""} ${message.replyTo?.text || ""}`
          .toLowerCase()
          .includes(search.trim().toLowerCase()),
      )
    : messages;
  const searchResults = search.trim()
    ? visibleMessages.filter((message) => !message.system && !message.deleted && `${message.user || ""} ${message.text || ""} ${message.replyTo?.text || ""}`.toLowerCase().includes(search.trim().toLowerCase()))
    : [];

  const scrollToEnd = (smooth = true) => {
    const el = boxRef.current;

    if (el) {
      el.scrollTo({
        top: el.scrollHeight,
        behavior: smooth ? "smooth" : "auto",
      });
    }
  };

  const onScroll = () => {
    const el = boxRef.current;
    if (!el) return;

    atBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 200;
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
    const rect = event.currentTarget.getBoundingClientRect();
    pressRef.current.timer = setTimeout(() => {
      pressRef.current.fired = true;
      setSelected({ msg, rect, mode: "reactions" });
      setSelectedMessageIds((previous) => previous.includes(String(msg._id)) ? previous : [...previous, String(msg._id)]);
      if (Capacitor.isNativePlatform()) Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
      else { try { navigator.vibrate?.(12); } catch { /* Haptics are optional. */ } }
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
    searchAnchorRef.current = null;
    setHighlightedMessage(null);
    setAtBottom(true);
    if (boxRef.current) boxRef.current.scrollTop = boxRef.current.scrollHeight;
  }, [currentRoom]);

  // When the keyboard opens/closes the list gets shorter/taller; keep the latest message in view.
  useEffect(() => {
    const el = boxRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;

    const observer = new ResizeObserver(() => {
      if (atBottomRef.current) scrollToEnd(false);
    });

    observer.observe(el);
    if (contentRef.current) observer.observe(contentRef.current);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const last = messages[messages.length - 1];
    const lastId = last?._id || last?.clientMessageId || null;
    const isNewMessage = lastId && lastId !== lastMessageIdRef.current;
    lastMessageIdRef.current = lastId;
    if (isNewMessage && last?.user !== user && !atBottomRef.current) setUnreadWhileAway((count) => count + 1);
    if (atBottomRef.current || (isNewMessage && last?.user === user)) {
      if (boxRef.current) boxRef.current.scrollTop = boxRef.current.scrollHeight;
    }
  }, [messages, loading, user]);

  useEffect(() => { setSearchIndex(0); }, [search, currentRoom]);
  const jumpToMessage = (messageId) => {
    if (!messageId || !boxRef.current) return;
    const target = [...boxRef.current.querySelectorAll("[data-message-id]")].find((element) => element.getAttribute("data-message-id") === String(messageId));
    if (!target) return;
    const box = boxRef.current;
    atBottomRef.current = false;
    setAtBottom(false);
    box.scrollTo({ top: box.scrollTop + target.getBoundingClientRect().top - box.getBoundingClientRect().top - box.clientHeight / 3, behavior: "smooth" });
    setHighlightedMessage(String(messageId));
  };
  const moveSearchResult = (direction) => {
    if (!searchResults.length) return;
    const next = (searchIndex + direction + searchResults.length) % searchResults.length;
    setSearchIndex(next);
    jumpToMessage(searchResults[next]._id);
  };

  useLayoutEffect(() => {
    const id = targetMessageId || searchAnchorRef.current;
    if (!id || !boxRef.current) return;
    const box = boxRef.current;
    const target = [...box.querySelectorAll("[data-message-id]")].find((element) => element.getAttribute("data-message-id") === String(id));
    if (!target) return;
    atBottomRef.current = false;
    setAtBottom(false);
    box.scrollTop += target.getBoundingClientRect().top - box.getBoundingClientRect().top - box.clientHeight / 3;
    if (targetMessageId) {
      searchAnchorRef.current = String(targetMessageId);
      setHighlightedMessage(String(targetMessageId));
      onTargetReachedRef.current?.();
    }
  }, [targetMessageId, messages]);
  useEffect(() => {
    if (!highlightedMessage) return undefined;
    const timer = setTimeout(() => { searchAnchorRef.current = null; setHighlightedMessage(null); }, 2200);
    return () => clearTimeout(timer);
  }, [highlightedMessage]);

  let prevDay = null;

  return (
    <div className="relative flex min-h-0 w-full flex-1 flex-col overflow-hidden bg-[#f2f2f2] dark:bg-coal">
      {/* Messages scroll area */}
      <div
        ref={boxRef}
        onScroll={onScroll}
        onWheel={() => { searchAnchorRef.current = null; }}
        onTouchStart={() => { searchAnchorRef.current = null; }}
        className="scroll-thin min-h-0 w-full flex-1 overflow-y-auto page-gutter py-4 sm:py-5"
      >
        <div ref={contentRef} className="mx-auto w-full max-w-3xl">
          {/* Loading skeleton */}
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

          {/* Empty state */}
          {!loading && !loadError && visibleMessages.length === 0 && (
            <p role="status" className="absolute inset-0 grid place-items-center px-4 text-center text-sm text-ink-600 dark:text-neutral-400">
              {search ? "No matching messages" : "No messages yet"}
            </p>
          )}

          {/* Message list */}
          {(!loading || visibleMessages.length > 0) &&
            visibleMessages.map((msg, i) => {
              const mine = msg.userId
                ? String(msg.userId) === String(userId)
                : msg.user === user;
              const quickForward = !msg.deleted && !msg.pendingState && onForwardMessage && (msg.attachment?.id || /https?:\/\//i.test(msg.text || ""));
              const mediaMessage = Boolean(msg.attachment?.id);
              const replyOriginal = msg.replyTo?.id ? messages.find((item) => String(item._id) === String(msg.replyTo.id)) : null;
              const replyText = msg.replyTo?.text || "";
              const replyHasMedia = Boolean(replyOriginal?.attachment?.id || replyOriginal?.voice?.id || /https?:\/\//i.test(replyOriginal?.text || "")) || ["Photo", "File", "Voice message"].includes(replyText) || /\.[a-z0-9]{2,5}(?:\s|$)/i.test(replyText);
              const textReplyNeedsRegularInset = Boolean(msg.replyTo?.id) && !mediaMessage && !msg.voice?.id && !replyHasMedia && !/https?:\/\//i.test(msg.text || "");
              const edgePaddedMessage = mediaMessage || Boolean(msg.voice?.id) || /https?:\/\//i.test(msg.text || "") || replyHasMedia || Boolean(msg.replyTo?.id);

              const prev = visibleMessages[i - 1];

              const currentDay = dayLabel(msg.timestamp);
              const showDay = currentDay !== prevDay;

              prevDay = currentDay;

              if (msg.system) return (
                <div key={msg._id || `${msg.timestamp}-${i}`} data-message-id={msg._id} className="w-full">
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

              const groupedWithPrev =
                !showDay &&
                sameSender(prev, msg) &&
                new Date(msg.timestamp).getTime() - new Date(prev.timestamp).getTime() < 5 * 60 * 1000;
              const next = visibleMessages[i + 1];
              const groupedWithNext =
                Boolean(next && !next.system) &&
                dayLabel(next.timestamp) === currentDay &&
                sameSender(msg, next) &&
                new Date(next.timestamp).getTime() - new Date(msg.timestamp).getTime() < 5 * 60 * 1000;

              // Consecutive bubbles soften the sender-side corners into a stack.
              const bubbleShape = mine
                ? `rounded-[14px] ${groupedWithPrev ? "rounded-tr-[5px]" : ""} ${groupedWithNext ? "rounded-br-[5px]" : "rounded-br-[4px]"}`
                : `rounded-[14px] ${groupedWithPrev ? "rounded-tl-[5px]" : ""} ${groupedWithNext ? "rounded-bl-[5px]" : "rounded-bl-[4px]"}`;

              const showSenderInsideBubble =
                !mine && !groupedWithPrev && !isDirect;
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

              return (
                <div
                  key={msg._id || `${msg.timestamp}-${i}`}
                  data-message-id={msg._id}
                  className={`w-full rounded-xl transition-colors duration-500 ${highlightedMessage === String(msg._id) ? "bg-iris-500/15" : ""}`}
                >
                  {/* Date separator */}
                  {showDay && (
                    <div className="my-4 flex w-full items-center gap-3 sm:gap-4">
                      <span className="h-px flex-1 bg-fog-200 dark:bg-white/10" />

                      <span className="shrink-0 rounded-full border border-fog-200 bg-white px-3 py-1 text-[0.6875rem] font-semibold tracking-wide text-ink-600/75 dark:border-white/10 dark:bg-white/[0.07] dark:text-neutral-300/80">
                        {currentDay}
                      </span>

                      <span className="h-px flex-1 bg-fog-200 dark:bg-white/10" />
                    </div>
                  )}

                  {/* Message row */}
                  <div
                    data-day-label={currentDay}
                    onClick={(event) => {
                      const id = String(msg._id);
                      if (event.target.closest?.("[data-message-bubble]") || !selectedMessageIds.includes(id)) return;
                      setSelectedMessageIds((previous) => previous.filter((selectedId) => selectedId !== id));
                      setSelected(null);
                    }}
                    className={`group flex w-full items-start gap-1.5 sm:gap-2 ${
                      mine ? "justify-end" : "justify-start"
                    } ${selectedMessageIds.includes(String(msg._id)) ? "rounded-xl bg-iris-500/20 dark:bg-iris-500/20" : ""} ${showDay ? "mt-0" : groupedWithPrev ? "mt-1" : "mt-3"}`}
                  >
                    {/* Incoming avatar */}
                    {!mine && !isDirect && (
                      <div className="w-8 shrink-0">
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

                    {/* Message content */}
                    <div
                      className={`relative flex min-w-0 flex-col ${!msg.deleted && activeReactions.length ? "mb-7 min-w-[64px]" : ""} ${
                        quickForward
                          ? "max-w-[calc(100%-44px)] sm:max-w-[70%]"
                          : "max-w-[85%] sm:max-w-[75%]"
                      } ${mine ? "items-end" : "items-start"}`}
                    >
                      {/* Deleted message */}
                      {msg.deleted ? (
                        <div
                          data-message-bubble="true"
                          className={`flex max-w-full flex-col border border-dashed px-1.5 py-1.5 text-sm ${bubbleShape} ${
                            mine
                              ? "border-white/40 bg-[#2863b8] text-white"
                              : "border-fog-300 bg-fog-100/80 text-ink-600/75 dark:border-white/15 dark:bg-white/[0.06] dark:text-neutral-300/80"
                          }`}
                        >
                          {showSenderInsideBubble && (
                            <span
                              className="mb-0.5 truncate text-xs font-bold tracking-wide"
                              style={{ color: colorFor(msg.user) }}
                            >
                              {senderUsername}
                            </span>
                          )}

                          <div className="flex items-center gap-2">
                            <FiTrash2
                              size={14}
                              className="shrink-0 opacity-70"
                            />

                            <span className="italic">
                              This message was deleted
                            </span>

                          </div>
                              <span className={`mt-1 self-end whitespace-nowrap text-[0.6875rem] leading-none ${mine ? "text-white/80" : "text-ink-600/75 dark:text-neutral-300/80"}`}>
                            {formatTime(msg.timestamp)}
                          </span>
                        </div>
                      ) : (
                        /* Normal message bubble */
                        <SwipeToReply disabled={Boolean(msg.pendingState || selectedMessageIds.length)} onReply={() => onReply?.(msg)} onSwipeStart={() => clearTimeout(pressRef.current.timer)} canReply={() => !pressRef.current.fired}>
                        <div
                          role="button"
                          data-message-bubble="true"
                          tabIndex={0}
                          onClickCapture={(event) => {
                            if (pressRef.current.fired) { event.preventDefault(); event.stopPropagation(); pressRef.current.fired = false; }
                          }}
                          onKeyDown={(e) => {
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
                            if (!msg.pendingState) startPress(e, msg);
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
                          title="Hold to react and select messages"
                            className={`animate-pop relative z-[1] flex max-w-full min-w-0 flex-col text-left text-[0.875rem] leading-[1.4] transition-colors duration-200 sm:text-[0.9375rem] ${edgePaddedMessage ? `overflow-hidden p-px ${mediaMessage && !msg.attachment.mimeType?.startsWith("image/") ? "w-[260px]" : ""}` : "px-2.5 py-1.5"} ${activeReactions.length ? "min-w-full" : ""} ${bubbleShape} ${
                            mine
                              ? "border border-transparent bg-[#2863b8] text-white"
                              : "border border-fog-200/80 bg-white text-ink-900 dark:border-white/10 dark:bg-coal-raised dark:text-neutral-100"
                          } ${selectedMessageIds.includes(String(msg._id)) ? "shadow-[inset_0_0_0_9999px_rgba(125,211,252,0.2)] dark:shadow-[inset_0_0_0_9999px_rgba(125,211,252,0.2)]" : ""}`}
                        >
                          {msg.forwarded && (
                            <span className={`mb-1 text-xs italic opacity-75 ${edgePaddedMessage ? "px-px pt-1" : ""}`}>
                              Forwarded
                            </span>
                          )}
                          {showSenderInsideBubble && (
                            <span
                              onClick={(e) => {
                                if (canOpenProfile) {
                                  e.stopPropagation();
                                  openProfile();
                                }
                              }}
                              className={`mb-0.5 truncate pt-1 text-xs font-bold tracking-wide ${edgePaddedMessage ? "pl-2" : ""} ${
                                canOpenProfile
                                  ? "cursor-pointer hover:underline"
                                  : ""
                              }`}
                              style={{ color: colorFor(msg.user) }}
                            >
                              {senderUsername}
                            </span>
                          )}
                          {msg.pendingState === "failed" && (
                            <span className="mb-1 text-xs font-semibold text-white">
                              Not confirmed · Tap to retry
                            </span>
                          )}

                          {msg.replyTo?.id && (
                            <ReplyPreview reply={msg.replyTo} original={replyOriginal} accountId={userId} mine={mine} compact={edgePaddedMessage || Boolean(msg.replyTo?.id)} onJump={() => jumpToMessage(msg.replyTo.id)} />
                          )}

                          {msg.attachment?.id ? (
                            <>
                              <AttachmentMessage
                                attachment={msg.attachment}
                                token={token}
                                accountId={userId}
                                mine={mine}
                                onForward={() => onForwardMessage?.(msg)}
                                onCopy={() => onCopy(msg)}
                                onRequestDelete={() => setDeleteTarget(msg)}
                              />
                              {msg.text && <span className="mt-1 max-w-full px-px"><MessageText text={msg.text} mine={mine} mentionMembers={mentionMembers} onMention={onOpenProfile} highlight={search} /></span>}
                              <span
                                className={`mt-1 inline-flex items-center gap-1 self-end whitespace-nowrap px-px pb-2 text-[0.6875rem] leading-none ${mine ? "text-white/85" : "text-ink-600/75 dark:text-neutral-300/80"}`}
                              >
                                {formatTime(msg.timestamp)}
                                {mine && <Ticks msg={msg} />}
                              </span>
                            </>
                          ) : msg.voice?.id ? (
                            <>
                              <div className="w-full px-1.5 py-1"><VoiceMessage
                                id={msg.voice.id}
                                duration={msg.voice.duration}
                                token={token}
                                accountId={userId}
                                mine={mine}
                                avatar={profile?.avatar}
                              /></div>
                              <span
                                className={`mt-0.5 inline-flex items-center gap-1 self-end whitespace-nowrap px-1.5 pb-1 text-[0.6875rem] leading-none ${
                                  mine
                                    ? "text-white/85"
                                    : "text-ink-600/75 dark:text-neutral-300/80"
                                }`}
                              >
                                {formatTime(msg.timestamp)}
                                {mine && <Ticks msg={msg} />}
                              </span>
                            </>
                          ) : (
                            <div className={`relative min-w-0 whitespace-pre-wrap break-words ${textReplyNeedsRegularInset ? "px-2" : ""}`}>
                              <MessageText text={msg.text} mine={mine} preview mentionMembers={mentionMembers} onMention={onOpenProfile} highlight={search} />
                              <span aria-hidden="true" className={`invisible ml-2 inline-flex items-center gap-0.5 whitespace-nowrap align-baseline text-[0.6875rem] leading-none ${edgePaddedMessage ? "mr-1" : ""}`}>
                                {msg.edited && "edited · "}{formatTime(msg.timestamp)}{mine && <Ticks msg={msg} />}
                              </span>
                              <span
                                className={`absolute ${edgePaddedMessage ? "bottom-1 right-1" : "bottom-0 right-0"} inline-flex items-center gap-0.5 whitespace-nowrap text-[0.6875rem] leading-none ${
                                  mine
                                    ? "text-white/85"
                                    : "text-ink-600/75 dark:text-neutral-300/80"
                                }`}
                              >
                                {msg.edited && "edited · "}
                                {formatTime(msg.timestamp)}
                                {mine && <Ticks msg={msg} />}
                              </span>
                            </div>
                          )}
                        </div>
                        </SwipeToReply>
                      )}
                      {!msg.deleted && activeReactions.length > 0 && (
                        <button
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
                          className={`absolute -bottom-6 ${mine ? "right-1" : "left-1"} z-10 inline-flex min-h-7 max-w-[min(70vw,280px)] items-center gap-0.5 overflow-hidden rounded-full border border-fog-200 bg-white px-2 py-0.5 text-sm leading-none shadow-sm dark:border-white/10 dark:bg-coal-raised`}
                        >
                          {activeReactions.slice(0, 3).map((reaction) => (
                            <span key={reaction.emoji}>{reaction.emoji}</span>
                          ))}
                          {!isDirect && (
                            <span className="ml-1 text-xs text-ink-600 dark:text-neutral-300">
                              {reactionCount}
                            </span>
                          )}
                        </button>
                      )}
                      {quickForward && (
                        <button type="button" aria-label="Forward message" title="Forward" onClick={(event) => { event.stopPropagation(); onForwardMessage(msg); }} className={`absolute top-1/2 z-10 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-full bg-fog-100 text-ink-600 shadow-sm dark:bg-coal-raised dark:text-neutral-200 ${mine ? "-left-10" : "-right-10"}`}>
                          <GoShareAndroid size={19} />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
        </div>
      </div>

      {search.trim() && <div className="pointer-events-auto absolute right-3 top-3 z-10 flex items-center gap-1 rounded-full border border-fog-200 bg-white/95 px-2 py-1 text-xs shadow-sm backdrop-blur dark:border-white/10 dark:bg-coal-raised/95"><span className="min-w-8 text-center font-medium tabular-nums">{searchResults.length ? `${searchIndex + 1}/${searchResults.length}` : "0/0"}</span><button type="button" disabled={!searchResults.length} onClick={() => moveSearchResult(-1)} aria-label="Previous match" className="grid h-7 w-7 place-items-center rounded-full hover:bg-fog-100 disabled:opacity-40 dark:hover:bg-white/10"><FiChevronUp size={16} /></button><button type="button" disabled={!searchResults.length} onClick={() => moveSearchResult(1)} aria-label="Next match" className="grid h-7 w-7 place-items-center rounded-full hover:bg-fog-100 disabled:opacity-40 dark:hover:bg-white/10"><FiChevronDown size={16} /></button></div>}
      {stickyDate && <div className={`pointer-events-none absolute left-1/2 top-2 z-[5] -translate-x-1/2 rounded-full border border-fog-200 bg-white/90 px-3 py-1 text-[0.6875rem] font-semibold text-ink-600 shadow-sm backdrop-blur transition-opacity duration-300 dark:border-white/10 dark:bg-coal-raised/90 dark:text-neutral-200 ${stickyDateVisible ? "opacity-100" : "opacity-0"}`}>{stickyDate}</div>}

      {/* Jump to latest */}
      {!atBottom && (
        <button
          type="button"
          onClick={() => { setUnreadWhileAway(0); scrollToEnd(); }}
          aria-label="Jump to latest message"
          className="absolute bottom-5 left-1/2 z-10 flex -translate-x-1/2 animate-pop items-center gap-2 rounded-full border border-fog-200 bg-white px-4 py-2 text-xs font-bold text-ink-700 transition hover:-translate-y-1 dark:border-white/10 dark:bg-coal-raised dark:text-white"
        >
          <FiArrowDown size={15} />
          {unreadWhileAway ? `${unreadWhileAway} new` : "Latest messages"}
        </button>
      )}

      {/* Message options */}
      {selected &&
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
            <div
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
                  className="pointer-events-auto absolute flex max-w-[calc(100vw-1rem)] animate-pop items-center overflow-hidden rounded-full bg-white/95 p-1 text-ink-900 ring-1 ring-fog-200 backdrop-blur transition-colors duration-300 dark:bg-coal-raised/95 dark:text-white dark:ring-white/10"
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
            </div>
          );
        })()}
      {deleteTarget && <div role="dialog" aria-modal="true" aria-labelledby="delete-message-title" className="fixed inset-0 z-[100] flex items-end justify-center bg-black/55 dialog-inset sm:items-center" onPointerDown={(event) => { if (event.target === event.currentTarget) setDeleteTarget(null); }}>
        <section className="max-h-full w-full max-w-sm overflow-y-auto rounded-3xl bg-white p-4 shadow-2xl sm:p-6 dark:bg-coal-raised"><h2 id="delete-message-title" className="text-lg font-bold">Delete {deleteTarget.bulk ? `${deleteTarget.messages.length} messages` : "message"}?</h2><p className="mt-2 text-sm text-ink-600 dark:text-neutral-300">Choose who these messages are deleted for.</p><div className="mt-4 space-y-2">
          <button type="button" onClick={() => { (deleteTarget.bulk ? deleteTarget.messages : [deleteTarget]).forEach((message) => onHideMessage?.(message)); setDeleteTarget(null); }} className="w-full rounded-xl border border-fog-200 px-4 py-3 text-left text-sm font-semibold hover:bg-fog-100 dark:border-white/10 dark:hover:bg-white/10">Delete for me</button>
          {(!deleteTarget.bulk ? deleteTarget.userId && String(deleteTarget.userId) === String(userId) : deleteTarget.messages.every((message) => message.userId && String(message.userId) === String(userId))) && <button type="button" onClick={() => { (deleteTarget.bulk ? deleteTarget.messages : [deleteTarget]).forEach((message) => onDeleteMessage(message._id)); setDeleteTarget(null); }} className="w-full rounded-xl bg-red-600 px-4 py-3 text-left text-sm font-semibold text-white hover:bg-red-700">Delete for everyone</button>}
          <button type="button" onClick={() => setDeleteTarget(null)} className="w-full rounded-xl px-4 py-3 text-left text-sm font-semibold text-ink-600 hover:bg-fog-100 dark:text-neutral-300 dark:hover:bg-white/10">Cancel</button>
        </div></section>
      </div>}
    </div>
  );
}

export default Messages;
