import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import { FiSend, FiCheck, FiEdit2, FiX, FiSmile, FiMic, FiTrash2, FiCornerUpLeft, FiPaperclip } from "react-icons/fi";
import socket from "../socket";
import { notify } from "../lib/notify";

const EmojiPicker = lazy(() => import("emoji-picker-react"));

const MAX_LENGTH = 2000;
const MAX_HEIGHT = 140;
const MAX_RECORD_SECONDS = 120;
const MIN_RECORD_MS = 700; // shorter than this counts as an accidental tap
const CANCEL_DISTANCE = 90; // px to slide left before release cancels

const pickMimeType = () => {
  if (typeof MediaRecorder === "undefined") return "";
  return (
    ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"].find((type) =>
      MediaRecorder.isTypeSupported?.(type),
    ) || ""
  );
};

const clock = (seconds) =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

function InputBox({ currentRoom, onLeave, editing, onCancelEdit, onSubmitEdit, replying, onCancelReply, onMessageConfirmed }) {
  const [message, setMessage] = useState("");
  const [showEmoji, setShowEmoji] = useState(false);
  const [pickerTheme, setPickerTheme] = useState("light");
  const [pickerHeight, setPickerHeight] = useState(360);
  const [recording, setRecording] = useState(false);
  const [sending, setSending] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [slide, setSlide] = useState(0); // negative px while sliding left

  const composerRef = useRef(null);
  const textareaRef = useRef(null);
  const pendingRef = useRef(null);
  const fileRef = useRef(null);

  // Recording state lives in refs so pointer handlers never see stale values.
  const recorderRef = useRef(null);
  const streamRef = useRef(null);
  const chunksRef = useRef([]);
  const holdingRef = useRef(false); // finger is still down
  const startXRef = useRef(0);
  const startedAtRef = useRef(0);
  const cancelledRef = useRef(false);
  const timerRef = useRef(null);
  const roomRef = useRef(currentRoom);
  roomRef.current = currentRoom;

  const hasText = Boolean(message.trim());

  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, MAX_HEIGHT)}px`;
  }, [message, recording]);

  useEffect(() => {
    if (!showEmoji) return;
    const close = (e) =>
      composerRef.current && !composerRef.current.contains(e.target) && setShowEmoji(false);
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [showEmoji]);

  useEffect(() => {
    if (!editing) return;
    setMessage(editing.text);
    requestAnimationFrame(() => textareaRef.current?.focus());
  }, [editing]);

  // Leaving the room mid-recording throws the recording away.
  useEffect(() => {
    setShowEmoji(false);
    return () => {
      if (recorderRef.current) discardRecording();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentRoom]);

  const releaseMic = () => {
    clearInterval(timerRef.current);
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
  };

  function discardRecording() {
    cancelledRef.current = true;
    holdingRef.current = false;
    try {
      recorderRef.current?.state !== "inactive" && recorderRef.current?.stop();
    } catch {
      /* already stopped */
    }
    recorderRef.current = null;
    releaseMic();
    setRecording(false);
    setSlide(0);
  }

  const finishRecording = (send) => {
    const recorder = recorderRef.current;
    if (!recorder) return;
    cancelledRef.current = !send;
    holdingRef.current = false;
    try {
      if (recorder.state !== "inactive") recorder.stop();
    } catch {
      /* already stopped */
    }
  };

  const startRecording = async (pointerId, target) => {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      return notify.error("Try a different browser to record voice messages.", {
        title: "Recording not supported",
        icon: "blocked",
        toastId: "voice-unsupported",
      });
    }
    if (!socket.connected) {
      return notify.error("Wait for the connection to come back, then try again.", {
        title: "Can't send right now",
        icon: "offline",
        toastId: "not-connected",
      });
    }

    holdingRef.current = true;
    cancelledRef.current = false;
    setSlide(0);

    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
      });
    } catch (error) {
      holdingRef.current = false;
      const noMic = error?.name === "NotFoundError" || error?.name === "OverconstrainedError";
      return notify.error(
        noMic
          ? "Connect a microphone and try again."
          : "Allow microphone access in your browser settings to record.",
        {
          title: noMic ? "No microphone found" : "Microphone blocked",
          icon: noMic ? "blocked" : "lock",
          toastId: "voice-error",
        },
      );
    }

    // Finger lifted while the permission prompt / mic was starting up.
    if (!holdingRef.current) {
      stream.getTracks().forEach((track) => track.stop());
      return notify.info("Hold the mic button while you speak, then let go to send.", {
        title: "Hold to record",
        toastId: "hold-hint",
      });
    }

    const mimeType = pickMimeType();
    let recorder;
    try {
      recorder = new MediaRecorder(stream, {
        ...(mimeType && { mimeType }),
        audioBitsPerSecond: 32000,
      });
    } catch {
      stream.getTracks().forEach((track) => track.stop());
      holdingRef.current = false;
      return notify.error("Voice recording isn't available on this device.", {
        title: "Recording failed",
        icon: "blocked",
      });
    }

    streamRef.current = stream;
    recorderRef.current = recorder;
    chunksRef.current = [];

    recorder.ondataavailable = (e) => e.data.size && chunksRef.current.push(e.data);
    recorder.onstop = async () => {
      const elapsed = Date.now() - startedAtRef.current;
      const type = recorder.mimeType || mimeType || "audio/webm";
      const chunks = chunksRef.current;
      const cancelled = cancelledRef.current;
      const room = roomRef.current;

      recorderRef.current = null;
      releaseMic();
      setRecording(false);
      setSlide(0);

      if (cancelled || !chunks.length) return;
      if (elapsed < MIN_RECORD_MS) {
        return notify.info("Hold the mic button while you speak, then let go to send.", {
          title: "Hold to record",
          toastId: "hold-hint",
        });
      }
      if (!socket.connected) {
        return notify.error("Your voice message wasn't sent. Check your connection and try again.", {
          title: "Can't send right now",
          icon: "offline",
          toastId: "not-connected",
        });
      }

      const audio = await new Blob(chunks, { type }).arrayBuffer();
      socket.emit("sendVoice", { room, audio, mimeType: type, duration: Math.round(elapsed / 1000) });
    };

    startedAtRef.current = Date.now();
    recorder.start(250);
    setSeconds(0);
    setRecording(true);
    setShowEmoji(false);
    navigator.vibrate?.(15);

    timerRef.current = setInterval(() => {
      const elapsed = (Date.now() - startedAtRef.current) / 1000;
      setSeconds(elapsed);
      if (elapsed >= MAX_RECORD_SECONDS) finishRecording(true); // auto-send at the limit
    }, 200);

    try {
      target.setPointerCapture(pointerId); // keep receiving moves even when the finger leaves the button
    } catch {
      /* not critical */
    }
  };

  const onMicDown = (e) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    e.preventDefault();
    startXRef.current = e.clientX;
    startRecording(e.pointerId, e.currentTarget);
  };

  const onMicMove = (e) => {
    if (!recorderRef.current) return;
    setSlide(Math.min(0, e.clientX - startXRef.current));
  };

  const onMicUp = (e) => {
    if (!holdingRef.current) return;
    holdingRef.current = false;
    if (!recorderRef.current) return; // still starting; startRecording notices holdingRef
    const dx = e.clientX - startXRef.current;
    finishRecording(dx > -CANCEL_DISTANCE);
  };

  const onMicCancel = () => {
    holdingRef.current = false;
    if (recorderRef.current) finishRecording(false);
  };

  const toggleEmoji = () => {
    setPickerTheme(document.documentElement.classList.contains("dark") ? "dark" : "light");
    const viewport = window.visualViewport?.height || window.innerHeight;
    setPickerHeight(Math.max(240, Math.min(380, Math.round(viewport * 0.5))));
    setShowEmoji((open) => !open);
  };

  const insertEmoji = (emoji) => {
    const el = textareaRef.current;
    const start = el?.selectionStart ?? message.length;
    const end = el?.selectionEnd ?? start;
    const next = message.slice(0, start) + emoji + message.slice(end);
    if (next.length > MAX_LENGTH) return;
    setMessage(next);
    requestAnimationFrame(() => el?.setSelectionRange(start + emoji.length, start + emoji.length));
  };

  const resetEditing = () => {
    setMessage("");
    onCancelEdit?.();
  };

  const send = () => {
    if (sending) return;
    const text = message.trim();
    if (!text) return;

    if (editing) {
      if (text !== editing.text) onSubmitEdit?.(editing._id, text);
      return resetEditing();
    }

    if (text === "/leave") {
      setMessage("");
      return onLeave?.();
    }

    if (!socket.connected) {
      return notify.error("Wait for the connection to come back, then try again.", {
        title: "Can't send right now",
        icon: "offline",
        toastId: "not-connected",
      });
    }

    const replyToId = replying?._id;
    const previous = pendingRef.current;
    const same = previous && previous.text === text && previous.room === currentRoom && previous.replyToId === replyToId;
    const clientMessageId = same ? previous.clientMessageId : (globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`);
    pendingRef.current = { text, room: currentRoom, replyToId, clientMessageId };
    setSending(true);
    socket.timeout(10000).emit("sendMessage", { message: pendingRef.current }, (error, result) => {
      setSending(false);
      if (error || !result?.ok) {
        notify.error(result?.error || "Couldn't confirm delivery. Your message is still here; tap send to retry.", { title: "Message not confirmed" });
        return;
      }
      onMessageConfirmed?.(result.message);
      pendingRef.current = null;
      setMessage((current) => current.trim() === text && roomRef.current === currentRoom ? "" : current);
      if (roomRef.current === currentRoom) onCancelReply?.();
      setShowEmoji(false);
      textareaRef.current?.focus();
    });
  };

  const sendFile = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const allowed = ["image/jpeg", "image/png", "image/webp", "image/gif", "application/pdf", "text/plain"];
    if (!allowed.includes(file.type) || file.size > 3 * 1024 * 1024) return notify.error("Choose an image, PDF, or text file up to 3 MB.", { title: "File not supported" });
    if (!socket.connected) return notify.error("Wait for the connection to come back, then try again.", { title: "Can't send right now", icon: "offline" });
    socket.emit("sendAttachment", { room: currentRoom, file: await file.arrayBuffer(), name: file.name, mimeType: file.type });
  };

  // Buttons must not steal focus from the textarea, or the keyboard flickers/closes.
  const keepFocus = (e) => e.preventDefault();
  const willCancel = slide < -CANCEL_DISTANCE;
  const slideProgress = Math.min(1, Math.abs(slide) / CANCEL_DISTANCE);

  return (
    <div className="shrink-0 select-none bg-[#f2f2f2] px-2.5 pt-2 pb-[max(0.625rem,var(--safe-bottom))] dark:bg-coal sm:px-5 sm:pb-4">
      <div className="mx-auto max-w-3xl">
        {editing && !recording && (
          <div className="mx-3 flex items-center gap-2.5 rounded-t-2xl border border-b-0 border-iris-600/25 bg-iris-600/10 px-4 py-2 text-ink-800 dark:text-neutral-100">
            <FiEdit2 size={14} className="shrink-0" />
            <span className="flex-1 truncate text-sm font-medium">Editing message</span>
            <button
              type="button"
              onMouseDown={keepFocus}
              onClick={resetEditing}
              aria-label="Cancel editing"
              className="grid h-7 w-7 place-items-center rounded-full transition hover:bg-black/5 dark:hover:bg-white/10"
            >
              <FiX size={16} />
            </button>
          </div>
        )}
        {replying && !editing && !recording && (
          <div className="mx-3 flex items-center gap-2.5 rounded-t-2xl border border-b-0 border-iris-600/25 bg-iris-600/10 px-4 py-2 text-ink-800 dark:text-neutral-100">
            <FiCornerUpLeft size={14} className="shrink-0" />
            <span className="flex-1 truncate text-sm font-medium">Replying to {replying.user}: {replying.text || (replying.voice ? "Voice message" : "Message")}</span>
            <button type="button" onMouseDown={keepFocus} onClick={onCancelReply} aria-label="Cancel reply" className="grid h-7 w-7 place-items-center rounded-full transition hover:bg-black/5 dark:hover:bg-white/10"><FiX size={16} /></button>
          </div>
        )}

        <div className="flex items-end gap-2">
          {/* Left: the pill */}
          <div
            ref={composerRef}
            className={`relative flex min-w-0 flex-1 items-end rounded-[26px] border bg-white p-1 shadow-sm transition-colors dark:bg-white/[0.07] ${
              editing
                ? "border-iris-500"
                : recording
                  ? "border-red-400/60"
                  : "border-fog-200 focus-within:border-iris-400 dark:border-white/10 dark:focus-within:border-white/25"
            }`}
          >
            {showEmoji && !recording && (
              <div className="absolute bottom-full left-0 z-20 mb-2 w-[min(350px,calc(100vw-1.25rem))] overflow-hidden rounded-2xl shadow-2xl ring-1 ring-black/5 dark:ring-white/10">
                <Suspense
                  fallback={<div style={{ height: pickerHeight }} className="bg-white dark:bg-coal-raised" />}
                >
                  <EmojiPicker
                    onEmojiClick={({ emoji }) => insertEmoji(emoji)}
                    theme={pickerTheme}
                    emojiStyle="native"
                    width="100%"
                    height={pickerHeight}
                    lazyLoadEmojis
                    skinTonesDisabled
                    previewConfig={{ showPreview: false }}
                  />
                </Suspense>
              </div>
            )}

            {recording ? (
              <div className="flex h-10 min-w-0 flex-1 items-center gap-3 px-3">
                <span className="h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-red-500" />
                <span className="w-11 shrink-0 text-[15px] font-medium tabular-nums text-ink-900 dark:text-neutral-100">
                  {clock(seconds)}
                </span>
                <span
                  className={`flex min-w-0 flex-1 items-center justify-center gap-1.5 truncate text-sm font-medium ${
                    willCancel ? "text-red-500" : "text-ink-500 dark:text-neutral-400"
                  }`}
                  style={{
                    transform: `translateX(${slide * 0.45}px)`,
                    opacity: willCancel ? 1 : 1 - slideProgress * 0.5,
                  }}
                >
                  {willCancel ? (
                    <>
                      <FiTrash2 size={15} /> Release to cancel
                    </>
                  ) : (
                    <>‹ Slide to cancel</>
                  )}
                </span>
              </div>
            ) : (
              <>
                <button
                  type="button"
                  onMouseDown={keepFocus}
                  onClick={toggleEmoji}
                  aria-label="Insert emoji"
                  aria-expanded={showEmoji}
                  title="Insert emoji"
                  className={`grid h-10 w-10 shrink-0 place-items-center rounded-full text-ink-600 transition active:scale-90 hover:bg-fog-100 dark:text-neutral-300 dark:hover:bg-white/10 ${
                    showEmoji ? "bg-fog-100 dark:bg-white/10" : ""
                  }`}
                >
                  <FiSmile size={21} />
                </button>
                <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp,image/gif,application/pdf,text/plain" onChange={sendFile} className="hidden" />
                <button type="button" onMouseDown={keepFocus} onClick={() => fileRef.current?.click()} aria-label="Attach photo or file" title="Attach photo or file" className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-ink-600 transition active:scale-90 hover:bg-fog-100 dark:text-neutral-300 dark:hover:bg-white/10"><FiPaperclip size={20} /></button>

                <textarea
                  ref={textareaRef}
                  rows={1}
                  maxLength={MAX_LENGTH}
                  value={message}
                  enterKeyHint="send"
                  autoComplete="off"
                  onChange={(e) => setMessage(e.target.value)}
                  onFocus={() => setShowEmoji(false)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape" && editing) resetEditing();
                    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      send();
                    }
                  }}
                  placeholder={editing ? "Edit your message…" : "Message"}
                  aria-label="Message"
                  // 16px stops iOS Safari from zooming the page when the field is focused
                  className="scroll-thin block max-h-[140px] min-h-[40px] min-w-0 flex-1 resize-none select-text overflow-y-auto bg-transparent px-1.5 py-2.5 text-[16px] leading-5 text-ink-900 outline-none placeholder:text-ink-500 dark:text-neutral-100 dark:placeholder:text-neutral-400"
                />
              </>
            )}
          </div>

          {/* Right: separate round button – send when there's text, hold-to-record when empty */}
          {hasText || editing ? (
            <button
              type="button"
              onMouseDown={keepFocus}
              onClick={send}
              disabled={!hasText || sending}
              aria-label={editing ? "Save edit" : "Send message"}
              className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-gradient-to-br from-iris-500 to-iris-700 text-white shadow-md transition active:scale-90 disabled:bg-fog-200 disabled:from-fog-200 disabled:to-fog-200 disabled:text-ink-400 disabled:shadow-none dark:disabled:bg-neutral-700 dark:disabled:from-neutral-700 dark:disabled:to-neutral-700 dark:disabled:text-neutral-500"
            >
              {sending ? <span className="h-5 w-5 animate-spin rounded-full border-2 border-white/40 border-t-white" /> : editing ? <FiCheck size={21} /> : <FiSend size={20} className="-ml-px mt-px" />}
            </button>
          ) : (
            <button
              type="button"
              onPointerDown={onMicDown}
              onPointerMove={onMicMove}
              onPointerUp={onMicUp}
              onPointerCancel={onMicCancel}
              onContextMenu={(e) => e.preventDefault()}
              aria-label="Hold to record a voice message"
              title="Hold to record"
              style={{ touchAction: "none", WebkitTouchCallout: "none", WebkitUserSelect: "none" }}
              className={`relative grid h-12 w-12 shrink-0 place-items-center rounded-full text-white shadow-md transition-transform duration-150 ${
                recording
                  ? "scale-[1.35] bg-red-500"
                  : "bg-gradient-to-br from-iris-500 to-iris-700 active:scale-95"
              }`}
            >
              {recording && (
                <span className="absolute inset-0 animate-ping rounded-full bg-red-500/30" aria-hidden="true" />
              )}
              <FiMic size={21} className="relative" />
            </button>
          )}
        </div>

        {!recording && !hasText && !editing && (
          <p className="sr-only">Hold the microphone button to record a voice message, release to send.</p>
        )}
      </div>
    </div>
  );
}

export default InputBox;
