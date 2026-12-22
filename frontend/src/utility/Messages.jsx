import { lazy, Suspense, useEffect, useRef, useState } from "react";
import {
  FiArrowDown,
  FiHash,
  FiTrash2,
  FiEdit2,
  FiCheck,
  FiX,
  FiCornerUpLeft,
  FiPlus,
} from "react-icons/fi";
import Avatar from "./Avatar";
import VoiceMessage from "./VoiceMessage";
import AttachmentMessage from "./AttachmentMessage";
import { colorFor, formatTime, dayLabel } from "../lib/config";

const EmojiPicker = lazy(() => import("emoji-picker-react"));
const DEFAULT_REACTIONS = ["👍", "❤️", "😂", "😮"];
const MAX_RECENT_REACTIONS = 30;

const hasOther = (list, senderId) =>
  (list || []).some((id) => String(id) !== String(senderId));

function Ticks({ msg }) {
  const read = hasOther(msg.readBy, msg.userId);
  const delivered = read || hasOther(msg.deliveredTo, msg.userId);
  const label = read ? "Read" : delivered ? "Delivered" : "Sent";
  const color = read ? "text-cyan-300" : "text-white/80";

  return (
    <span
      className="inline-flex shrink-0 items-center"
      aria-label={label}
      title={label}
    >
      <FiCheck size={15} strokeWidth={3} className={color} />
      {delivered && (
        <FiCheck size={15} strokeWidth={3} className={`-ml-2.5 ${color}`} />
      )}
    </span>
  );
}

function Messages({
  messages = [],
  user,
  userId,
  peerId,
  isDirect = false,
  currentRoom,
  loading,
  onStartEdit,
  onDeleteMessage,
  onReply,
  onReact,
  profiles = {},
  onOpenProfile,
  token,
  search = "",
}) {
  const boxRef = useRef(null);
  const pressRef = useRef({ timer: null, fired: false, x: 0, y: 0 });

  const [atBottom, setAtBottom] = useState(true);
  const [selected, setSelected] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [recentReactions, setRecentReactions] = useState([]);
  const [pickerTheme, setPickerTheme] = useState("light");
  const reactionStorageKey = `whisperRecentReactions:${userId || "guest"}`;
  const reactions = [...recentReactions, ...DEFAULT_REACTIONS.filter((emoji) => !recentReactions.includes(emoji))];

  useEffect(() => {
    try {
      const stored = JSON.parse(localStorage.getItem(reactionStorageKey) || "[]");
      setRecentReactions(Array.isArray(stored) ? [...new Set(stored.filter((emoji) => typeof emoji === "string" && emoji.length > 0 && emoji.length <= 64))].slice(0, MAX_RECENT_REACTIONS) : []);
    } catch { setRecentReactions([]); }
  }, [reactionStorageKey]);

  const chooseReaction = (messageId, emoji) => {
    if (!emoji || emoji.length > 64) return;
    const next = [emoji, ...recentReactions.filter((item) => item !== emoji)].slice(0, MAX_RECENT_REACTIONS);
    setRecentReactions(next);
    try { localStorage.setItem(reactionStorageKey, JSON.stringify(next)); } catch { /* Saving recent reactions is optional. */ }
    onReact?.(messageId, emoji);
    setSelected(null);
  };
  const visibleMessages = search.trim()
    ? messages.filter((message) => `${message.user || ""} ${message.text || ""} ${message.replyTo?.text || ""}`.toLowerCase().includes(search.trim().toLowerCase()))
    : messages;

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

    setAtBottom(el.scrollHeight - el.scrollTop - el.clientHeight < 120);
    clearTimeout(pressRef.current.timer);
    setSelected(null);
  };

  useEffect(() => () => clearTimeout(pressRef.current.timer), []);

  useEffect(() => {
    if (!selected) return undefined;
    const closeOnEscape = (event) => { if (event.key === "Escape") setSelected(null); };
    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, [selected]);

  const startPress = (event, msg) => {
    if (event.button !== 0 || event.target.closest("button, a, [role='slider']")) return;
    clearTimeout(pressRef.current.timer);
    pressRef.current.fired = false;
    pressRef.current.x = event.clientX;
    pressRef.current.y = event.clientY;
    const bubble = event.currentTarget;
    pressRef.current.timer = setTimeout(() => {
      pressRef.current.fired = true;
      setConfirmDelete(false);
      setSelected({ msg, rect: bubble.getBoundingClientRect(), mode: "reactions" });
    }, 550);
  };

  const movePress = (event) => {
    if (Math.hypot(event.clientX - pressRef.current.x, event.clientY - pressRef.current.y) > 10) clearTimeout(pressRef.current.timer);
  };

  useEffect(() => {
    clearTimeout(pressRef.current.timer);
    setSelected(null);
    setConfirmDelete(false);
  }, [currentRoom]);

  useEffect(() => {
    scrollToEnd(false);
  }, [currentRoom, loading]);

  // When the keyboard opens/closes the list gets shorter/taller; keep the latest message in view.
  const atBottomRef = useRef(true);
  atBottomRef.current = atBottom;

  useEffect(() => {
    const el = boxRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;

    const observer = new ResizeObserver(() => {
      if (atBottomRef.current) scrollToEnd(false);
    });

    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const last = messages[messages.length - 1];

    if (atBottom || last?.user === user) {
      scrollToEnd();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages]);

  let prevDay = null;

  return (
    <div className="relative flex min-h-0 w-full flex-1 flex-col overflow-hidden bg-[#f2f2f2] dark:bg-coal">
      {/* Messages scroll area */}
      <div
        ref={boxRef}
        onScroll={onScroll}
        className="scroll-thin min-h-0 w-full flex-1 overflow-y-auto px-3 py-3.5 sm:px-6 sm:py-5"
      >
        <div className="mx-auto w-full max-w-3xl p-2 sm:p-4">
          {/* Loading skeleton */}
          {loading && (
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

          {/* Empty state */}
          {!loading && visibleMessages.length === 0 && (
            <div className="flex min-h-[55vh] w-full flex-col items-center justify-center px-4 text-center animate-fade">
              <div className="mb-5 grid h-20 w-20 place-items-center rounded-3xl border border-iris-500/10 bg-iris-500/10 text-iris-500">
                <FiHash size={32} />
              </div>

              <h3 className="font-display text-2xl font-bold tracking-tight text-ink-900 dark:text-white">
                {search ? "No matching messages" : `Welcome to #${currentRoom}`}
              </h3>

              <p className="mt-2 max-w-xs text-sm leading-relaxed text-ink-600/75 dark:text-neutral-300/80">
                {search ? "Try a different word or clear your search." : "This is your space. Start a conversation and make it yours."}
              </p>

              {!search && <div className="mt-5 rounded-full border border-fog-200 bg-white px-4 py-2 text-xs font-medium text-ink-600/75 dark:border-white/10 dark:bg-white/[0.07] dark:text-neutral-300/80">
                Say hello 👋
              </div>}
            </div>
          )}

          {/* Message list */}
          {!loading &&
            visibleMessages.map((msg, i) => {
              const mine =
                (msg.userId && String(msg.userId) === String(userId)) ||
                msg.user === user;

              const prev = visibleMessages[i - 1];
              const next = visibleMessages[i + 1];

              const currentDay = dayLabel(msg.timestamp);
              const showDay = currentDay !== prevDay;

              prevDay = currentDay;

              const profile = profiles[String(msg.userId)];
              const senderUsername = profile?.username || msg.user;

              const canOpenProfile = Boolean(msg.userId && onOpenProfile);
              const openProfile = () =>
                canOpenProfile && onOpenProfile(msg.userId);

              const sameSender = (a, b) =>
                Boolean(
                  a &&
                    b &&
                    ((a.userId &&
                      b.userId &&
                      String(a.userId) === String(b.userId)) ||
                      a.user === b.user)
                );

              const groupedWithPrev =
                !showDay &&
                sameSender(prev, msg) &&
                msg.timestamp - prev.timestamp < 5 * 60 * 1000;

              const groupedWithNext =
                next &&
                dayLabel(next.timestamp) === currentDay &&
                sameSender(msg, next) &&
                next.timestamp - msg.timestamp < 5 * 60 * 1000;

              const bubbleShape = mine
                ? groupedWithNext
                  ? "rounded-2xl"
                  : "rounded-2xl rounded-br-md"
                : groupedWithNext
                  ? "rounded-2xl"
                  : "rounded-2xl rounded-bl-md";

              const showSenderInsideBubble =
                !mine && !groupedWithPrev && !isDirect;

              return (
                <div
                  key={msg._id || `${msg.timestamp}-${i}`}
                  className="w-full"
                >
                  {/* Date separator */}
                  {showDay && (
                    <div className="my-4 flex w-full items-center gap-3 sm:gap-4">
                      <span className="h-px flex-1 bg-fog-200 dark:bg-white/10" />

                      <span className="shrink-0 rounded-full border border-fog-200 bg-white px-3 py-1 text-[11px] font-semibold tracking-wide text-ink-600/75 dark:border-white/10 dark:bg-white/[0.07] dark:text-neutral-300/80">
                        {currentDay}
                      </span>

                      <span className="h-px flex-1 bg-fog-200 dark:bg-white/10" />
                    </div>
                  )}

                  {/* Message row */}
                  <div
                    className={`group flex w-full items-end gap-1.5 sm:gap-2 ${
                      mine ? "justify-end" : "justify-start"
                    } ${groupedWithPrev ? "mt-0.5" : "mt-2"}`}
                  >
                    {/* Incoming avatar */}
                    {!mine && !isDirect && (
                      <div className="w-8 shrink-0">
                        {!groupedWithNext && (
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
                              size={32}
                            />
                          </button>
                        )}
                      </div>
                    )}

                    {/* Message content */}
                    <div
                      className={`flex min-w-0 flex-col ${
                        !mine && isDirect
                          ? "max-w-[calc(100%-16px)] sm:max-w-[75%]"
                          : "max-w-[calc(100%-40px)] sm:max-w-[75%]"
                      } ${mine ? "items-end" : "items-start"}`}
                    >
                      {/* Deleted message */}
                      {msg.deleted ? (
                        <div
                          className={`flex max-w-full flex-col border border-dashed px-3.5 py-2 text-sm ${bubbleShape} ${
                            mine
                              ? "border-white/40 bg-[#3e49a6] text-white/90"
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

                            <span
                              className={`ml-1 inline-flex translate-y-[1px] whitespace-nowrap text-[11px] leading-none ${
                                mine
                                  ? "text-white/80"
                                  : "text-ink-600/75 dark:text-neutral-300/80"
                              }`}
                            >
                              {formatTime(msg.timestamp)}
                            </span>
                          </div>
                        </div>
                      ) : (
                        /* Normal message bubble */
                        <div
                          role="button"
                          tabIndex={0}
                          onKeyDown={(e) => {
                            if (e.target !== e.currentTarget) return;
                            if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setSelected({ msg, rect: e.currentTarget.getBoundingClientRect(), mode: "actions" }); setConfirmDelete(false); }
                            if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) { e.preventDefault(); setSelected({ msg, rect: e.currentTarget.getBoundingClientRect(), mode: "reactions" }); setConfirmDelete(false); }
                          }}
                          onPointerDown={(e) => startPress(e, msg)}
                          onPointerMove={movePress}
                          onPointerUp={() => clearTimeout(pressRef.current.timer)}
                          onPointerCancel={() => clearTimeout(pressRef.current.timer)}
                          onContextMenu={(e) => { if (e.target.closest("button, a, [role='slider']")) return; e.preventDefault(); clearTimeout(pressRef.current.timer); pressRef.current.fired = true; setSelected({ msg, rect: e.currentTarget.getBoundingClientRect(), mode: "reactions" }); setConfirmDelete(false); }}
                          onClick={(e) => {
                            if (pressRef.current.fired) { pressRef.current.fired = false; return; }
                            setSelected({ msg, rect: e.currentTarget.getBoundingClientRect(), mode: "actions" });
                            setConfirmDelete(false);
                          }}
                          title="Tap for actions; hold or right-click to react"
                          className={`animate-pop relative flex max-w-full flex-col px-3.5 py-2 text-left text-[15px] leading-[1.45] transition-colors duration-200 ${bubbleShape} ${
                            mine
                              ? "bg-[#3e49a6] text-white"
                              : "border border-fog-200/80 bg-white text-ink-900 dark:border-white/10 dark:bg-white/[0.07] dark:text-neutral-100"
                          } ${
                            "cursor-pointer active:scale-[0.99]"
                          }`}
                        >
                          {showSenderInsideBubble && (
                            <span
                              onClick={(e) => {
                                if (canOpenProfile) {
                                  e.stopPropagation();
                                  openProfile();
                                }
                              }}
                              className={`mb-0.5 truncate text-xs font-bold tracking-wide ${
                                canOpenProfile
                                  ? "cursor-pointer hover:underline"
                                  : ""
                              }`}
                              style={{ color: colorFor(msg.user) }}
                            >
                              {senderUsername}
                            </span>
                          )}

                          {msg.replyTo?.id && (
                            <div className={`mb-1.5 border-l-2 pl-2 text-xs ${mine ? "border-white/60 text-white/80" : "border-iris-400 text-ink-600 dark:text-neutral-300"}`}>
                              <span className="block font-semibold">{msg.replyTo.user}</span>
                              <span className="block truncate">{msg.replyTo.text}</span>
                            </div>
                          )}

                          {msg.attachment?.id ? (
                            <>
                              <AttachmentMessage attachment={msg.attachment} token={token} mine={mine} />
                              <span className={`mt-1 inline-flex items-center gap-1 self-end whitespace-nowrap text-[11px] leading-none ${mine ? "text-white/85" : "text-ink-600/75 dark:text-neutral-300/80"}`}>{formatTime(msg.timestamp)}{mine && <Ticks msg={msg} />}</span>
                            </>
                          ) : msg.voice?.id ? (
                            <>
                              <VoiceMessage
                                id={msg.voice.id}
                                duration={msg.voice.duration}
                                token={token}
                                mine={mine}
                              />
                              <span
                                className={`mt-0.5 inline-flex items-center gap-1 self-end whitespace-nowrap text-[11px] leading-none ${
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
                          <span className="whitespace-pre-wrap break-words">
                            <span>{msg.text}</span>

                            <span
                              className={`ml-2 inline-flex translate-y-[2px] items-center gap-1 whitespace-nowrap text-[11px] leading-none ${
                                mine
                                  ? "text-white/85"
                                  : "text-ink-600/75 dark:text-neutral-300/80"
                              }`}
                            >
                              {msg.edited && "edited · "}
                              {formatTime(msg.timestamp)}
                              {mine && <Ticks msg={msg} />}
                            </span>
                          </span>
                          )}
                        </div>
                      )}
                      {!msg.deleted && (msg.reactions || []).length > 0 && (
                        <div className="mt-1 flex flex-wrap gap-1">
                          {msg.reactions.filter((reaction) => reaction.userIds?.length).map((reaction) => {
                            const reacted = reaction.userIds.some((id) => String(id) === String(userId));
                            return <button key={reaction.emoji} type="button" onClick={() => onReact?.(msg._id, reaction.emoji)} className={`rounded-full border px-2 py-0.5 text-xs transition ${reacted ? "border-iris-400 bg-iris-500/15" : "border-fog-200 bg-white dark:border-white/10 dark:bg-white/10"}`}>{reaction.emoji} {reaction.userIds.length}</button>;
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
        </div>
      </div>

      {/* Jump to latest */}
      {!atBottom && (
        <button
          type="button"
          onClick={() => scrollToEnd()}
          aria-label="Jump to latest message"
          className="absolute bottom-5 left-1/2 z-10 flex -translate-x-1/2 animate-pop items-center gap-2 rounded-full border border-fog-200 bg-white px-5 py-2.5 text-xs font-bold text-ink-700 transition hover:-translate-y-1 dark:border-white/10 dark:bg-coal-raised dark:text-white"
        >
          <FiArrowDown size={15} />
          New messages
        </button>
      )}

      {/* Message options */}
      {selected &&
        (() => {
          const { msg: target, rect, mode } = selected;
          const below = rect.top < 110;
          const top = below ? rect.bottom + 8 : rect.top - 46;
          const menuWidth = mode === "reactions" ? Math.min(320, window.innerWidth - 16, reactions.length * 42 + 56) : 120;
          const right = Math.max(8, Math.min(window.innerWidth - menuWidth - 8, window.innerWidth - rect.right));
          const mine = (target.userId && String(target.userId) === String(userId)) || target.user === user;

          return (
            <div
              className="fixed inset-0 z-50"
              role="dialog"
              aria-label={mode === "picker" ? "Choose a reaction" : mode === "reactions" ? "React to message" : "Message actions"}
              onKeyDown={(e) => { if (e.key === "Escape") setSelected(null); }}
              onMouseDown={(e) => {
                if (e.target === e.currentTarget) setSelected(null);
              }}
            >
              {mode === "picker" ? (
                <div className="absolute bottom-[max(1rem,var(--safe-bottom))] left-1/2 w-[min(350px,calc(100vw-2rem))] -translate-x-1/2 overflow-hidden rounded-2xl bg-white shadow-2xl dark:bg-coal-raised">
                  <div className="flex items-center justify-between px-4 py-2"><span className="text-sm font-semibold">Choose a reaction</span><button type="button" aria-label="Close emoji picker" onClick={() => setSelected({ ...selected, mode: "reactions" })} className="rounded-full p-2 hover:bg-fog-100 dark:hover:bg-white/10"><FiX size={18} /></button></div>
                  <Suspense fallback={<div className="h-72" aria-busy="true" />}><EmojiPicker onEmojiClick={({ emoji }) => chooseReaction(target._id, emoji)} theme={pickerTheme} emojiStyle="native" width="100%" height={Math.min(350, Math.max(200, window.innerHeight - 150))} lazyLoadEmojis previewConfig={{ showPreview: false }} /></Suspense>
                </div>
              ) : <div
                className="absolute flex animate-pop items-center overflow-hidden rounded-full bg-white/95 p-1 text-ink-900 ring-1 ring-fog-200 backdrop-blur transition-colors duration-300 dark:bg-coal-raised/95 dark:text-white dark:ring-white/10"
                style={{ top, right, ...(mode === "reactions" ? { width: menuWidth } : {}) }}
              >
                {mode === "reactions" ? (
                  <><div className="scroll-thin flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto px-1" aria-label="Recent reactions">
                    {reactions.map((emoji) => <button key={emoji} type="button" aria-label={`React ${emoji}`} onClick={() => chooseReaction(target._id, emoji)} className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-xl transition hover:bg-fog-100 dark:hover:bg-white/10">{emoji}</button>)}
                  </div><button type="button" aria-label="Choose another emoji" title="Choose another emoji" onClick={() => { setPickerTheme(document.documentElement.classList.contains("dark") ? "dark" : "light"); setSelected({ ...selected, mode: "picker" }); }} className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-ink-700 hover:bg-fog-100 dark:text-white dark:hover:bg-white/10"><FiPlus size={20} /></button></>
                ) : !confirmDelete ? (
                  <>
                    <button type="button" aria-label="Reply" title="Reply" onClick={() => { onReply?.(target); setSelected(null); }} className="grid h-9 w-9 place-items-center rounded-full transition hover:bg-fog-100 dark:hover:bg-white/10"><FiCornerUpLeft size={16} /></button>
                    {mine && <>
                    <span aria-hidden="true" className="mx-0.5 h-5 w-px bg-fog-200 dark:bg-white/15" />
                    {!target.voice?.id && !target.attachment?.id && (
                      <>
                    <button
                      type="button"
                      aria-label="Edit message"
                      title="Edit message"
                      onClick={() => {
                        onStartEdit?.(target);
                        setSelected(null);
                      }}
                      className="grid h-9 w-9 place-items-center rounded-full transition hover:bg-fog-100 active:scale-95 dark:hover:bg-white/10"
                    >
                      <FiEdit2 size={16} />
                    </button>
                    <span aria-hidden="true" className="mx-0.5 h-5 w-px bg-fog-200 dark:bg-white/15" />

                      </>
                    )}

                    <button
                      type="button"
                      aria-label="Delete message"
                      title="Delete message"
                      onClick={() => setConfirmDelete(true)}
                      className="grid h-9 w-9 place-items-center rounded-full text-red-500 transition hover:bg-red-500/10 active:scale-95 dark:text-red-400"
                    >
                      <FiTrash2 size={16} />
                    </button>
                    </>}
                  </>
                ) : (
                  <>
                    <span className="pl-3.5 pr-2 text-[13px] font-semibold text-red-500 dark:text-red-400">
                      Delete?
                    </span>

                    <button
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                      aria-label="Cancel"
                      className="grid h-8 w-8 place-items-center rounded-full transition-colors duration-300 hover:bg-fog-100 active:scale-95 dark:hover:bg-white/10"
                    >
                      <FiX size={16} />
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        onDeleteMessage(target._id);
                        setSelected(null);
                      }}
                      aria-label="Confirm delete"
                      className="grid h-8 w-8 place-items-center rounded-full bg-red-500 text-white transition hover:bg-red-600 active:scale-95"
                    >
                      <FiCheck size={16} strokeWidth={3} />
                    </button>
                  </>
                )}
              </div>}
            </div>
          );
        })()}
    </div>
  );
}

export default Messages;
