import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import { FiSend, FiCheck, FiEdit2, FiX, FiSmile, FiMic, FiSquare } from "react-icons/fi";
import socket from "../socket";
import { notify } from "../lib/notify";

const EmojiPicker = lazy(() => import("emoji-picker-react"));

const MAX_LENGTH = 2000;
const MAX_HEIGHT = 140;
const SpeechRecognition =
  typeof window !== "undefined" && (window.SpeechRecognition || window.webkitSpeechRecognition);

// Join two pieces of dictated text with a single space.
const join = (a, b) => {
  const left = a || "";
  const right = (b || "").replace(/^\s+/, "");
  if (!left) return right;
  if (!right) return left;
  return /\s$/.test(left) ? left + right : `${left} ${right}`;
};

function InputBox({ currentRoom, onLeave, editing, onCancelEdit, onSubmitEdit }) {
  const [message, setMessage] = useState("");
  const [listening, setListening] = useState(false);
  const [showEmoji, setShowEmoji] = useState(false);
  const [pickerTheme, setPickerTheme] = useState("light");
  const [pickerHeight, setPickerHeight] = useState(360);

  const composerRef = useRef(null);
  const textareaRef = useRef(null);
  const recognitionRef = useRef(null);
  const wantListeningRef = useRef(false);
  const baseTextRef = useRef(""); // text that is already "final" while dictating

  // Grow the textarea with its content, up to MAX_HEIGHT.
  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, MAX_HEIGHT)}px`;
  }, [message]);

  // Close the emoji picker when tapping outside the composer.
  useEffect(() => {
    if (!showEmoji) return;
    const close = (e) =>
      composerRef.current && !composerRef.current.contains(e.target) && setShowEmoji(false);
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [showEmoji]);

  // Start editing a message.
  useEffect(() => {
    if (!editing) return;
    setMessage(editing.text);
    baseTextRef.current = editing.text;
    requestAnimationFrame(() => textareaRef.current?.focus());
  }, [editing]);

  // Switching rooms: stop dictation and close the picker.
  useEffect(() => {
    stopListening();
    setShowEmoji(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentRoom]);

  useEffect(() => () => stopListening(), []);

  function stopListening() {
    wantListeningRef.current = false;
    try {
      recognitionRef.current?.stop();
    } catch {
      /* already stopped */
    }
    setListening(false);
  }

  const startListening = () => {
    if (!SpeechRecognition) {
      return notify.error("Voice typing isn't available in this browser. Try Chrome or Safari.", {
        title: "Voice typing not supported",
        icon: "blocked",
        toastId: "voice-unsupported",
      });
    }

    const recognition = new SpeechRecognition();
    recognition.lang = navigator.language || "en-US";
    recognition.interimResults = true;
    recognition.continuous = false;
    recognition.maxAlternatives = 1;

    recognition.onresult = (event) => {
      let finalText = "";
      let interimText = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const piece = event.results[i][0].transcript;
        if (event.results[i].isFinal) finalText += piece;
        else interimText += piece;
      }
      if (finalText) baseTextRef.current = join(baseTextRef.current, finalText);
      setMessage(join(baseTextRef.current, interimText).slice(0, MAX_LENGTH));
    };

    recognition.onerror = (event) => {
      if (event.error === "no-speech" || event.error === "aborted") return;
      wantListeningRef.current = false;
      const blocked = event.error === "not-allowed" || event.error === "service-not-allowed";
      notify.error(
        blocked
          ? "Allow microphone access in your browser settings to use voice typing."
          : "Voice typing stopped unexpectedly. Please try again.",
        {
          title: blocked ? "Microphone blocked" : "Voice typing failed",
          icon: blocked ? "lock" : "blocked",
          toastId: "voice-error",
        },
      );
    };

    recognition.onend = () => {
      // Browsers end a session after a pause; keep going until the user taps stop.
      if (wantListeningRef.current) {
        try {
          recognition.start();
          return;
        } catch {
          /* fall through and stop */
        }
      }
      wantListeningRef.current = false;
      setListening(false);
    };

    baseTextRef.current = message;
    recognitionRef.current = recognition;
    wantListeningRef.current = true;
    try {
      recognition.start();
      setListening(true);
      setShowEmoji(false);
    } catch {
      wantListeningRef.current = false;
    }
  };

  const toggleVoice = () => (listening ? stopListening() : startListening());

  const toggleEmoji = () => {
    setPickerTheme(document.documentElement.classList.contains("dark") ? "dark" : "light");
    const viewport = window.visualViewport?.height || window.innerHeight;
    // Keep the picker fully visible even on short screens / with the keyboard open.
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
    baseTextRef.current = next;
    requestAnimationFrame(() => el?.setSelectionRange(start + emoji.length, start + emoji.length));
  };

  const resetEditing = () => {
    setMessage("");
    baseTextRef.current = "";
    onCancelEdit?.();
  };

  const send = () => {
    const text = message.trim();
    if (!text) return;
    if (listening) stopListening();

    if (editing) {
      if (text !== editing.text) onSubmitEdit?.(editing._id, text);
      return resetEditing();
    }

    if (text === "/leave") {
      setMessage("");
      baseTextRef.current = "";
      return onLeave?.();
    }

    if (!socket.connected) {
      return notify.error("Wait for the connection to come back, then try again.", {
        title: "Can't send right now",
        icon: "offline",
        toastId: "not-connected",
      });
    }

    socket.emit("sendMessage", { message: { text, room: currentRoom } });
    setMessage("");
    baseTextRef.current = "";
    setShowEmoji(false);
    textareaRef.current?.focus(); // keep the keyboard open for the next message
  };

  const enabled = Boolean(message.trim());
  // Tapping these buttons must not steal focus from the textarea, or the keyboard flickers/closes.
  const keepFocus = (e) => e.preventDefault();

  const iconButton =
    "grid h-10 w-10 shrink-0 place-items-center rounded-full text-ink-600 transition active:scale-90 hover:bg-fog-100 dark:text-neutral-300 dark:hover:bg-white/10";

  return (
    <div className="shrink-0 bg-[#f2f2f2] px-2.5 pt-2 pb-[max(0.625rem,env(safe-area-inset-bottom))] dark:bg-coal sm:px-5 sm:pb-4">
      <div className="mx-auto max-w-3xl">
        {editing && (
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

        <div
          ref={composerRef}
          className={`relative flex items-end gap-0.5 rounded-[28px] border bg-white p-1 shadow-sm transition-colors dark:bg-white/[0.07] ${
            editing
              ? "border-iris-500"
              : listening
                ? "border-red-400/70"
                : "border-fog-200 focus-within:border-iris-400 dark:border-white/10 dark:focus-within:border-white/25"
          }`}
        >
          {showEmoji && (
            <div className="absolute bottom-full left-0 z-20 mb-2 w-[min(350px,calc(100vw-1.25rem))] overflow-hidden rounded-2xl shadow-2xl ring-1 ring-black/5 dark:ring-white/10">
              <Suspense
                fallback={
                  <div
                    style={{ height: pickerHeight }}
                    className="bg-white dark:bg-coal-raised"
                  />
                }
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

          <button
            type="button"
            onMouseDown={keepFocus}
            onClick={toggleEmoji}
            aria-label="Insert emoji"
            aria-expanded={showEmoji}
            title="Insert emoji"
            className={`${iconButton} ${showEmoji ? "bg-fog-100 dark:bg-white/10" : ""}`}
          >
            <FiSmile size={20} />
          </button>

          <textarea
            ref={textareaRef}
            rows={1}
            maxLength={MAX_LENGTH}
            value={message}
            enterKeyHint="send"
            autoComplete="off"
            autoCorrect="on"
            onChange={(e) => {
              setMessage(e.target.value);
              baseTextRef.current = e.target.value; // typing while dictating keeps both
            }}
            onFocus={() => setShowEmoji(false)}
            onKeyDown={(e) => {
              if (e.key === "Escape" && editing) resetEditing();
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                send();
              }
            }}
            placeholder={listening ? "Listening…" : editing ? "Edit your message…" : "Write something…"}
            aria-label="Message"
            // 16px stops iOS Safari from zooming the page when the field is focused
            className="scroll-thin block max-h-[140px] min-h-[40px] min-w-0 flex-1 resize-none overflow-y-auto bg-transparent px-1.5 py-2.5 text-[16px] leading-5 text-ink-900 outline-none placeholder:text-ink-500 dark:text-neutral-100 dark:placeholder:text-neutral-400"
          />

          <button
            type="button"
            onMouseDown={keepFocus}
            onClick={toggleVoice}
            aria-label={listening ? "Stop voice typing" : "Start voice typing"}
            aria-pressed={listening}
            title={listening ? "Stop voice typing" : "Voice typing"}
            className={`relative grid h-10 w-10 shrink-0 place-items-center rounded-full transition active:scale-90 ${
              listening
                ? "bg-red-500/10 text-red-500"
                : "text-ink-600 hover:bg-fog-100 dark:text-neutral-300 dark:hover:bg-white/10"
            }`}
          >
            {listening && (
              <span className="absolute inset-1 animate-ping rounded-full bg-red-500/25" aria-hidden="true" />
            )}
            {listening ? <FiSquare size={15} fill="currentColor" className="relative" /> : <FiMic size={20} />}
          </button>

          <button
            type="button"
            onMouseDown={keepFocus}
            onClick={send}
            disabled={!enabled}
            aria-label={editing ? "Save edit" : "Send message"}
            className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-gradient-to-br from-iris-500 to-iris-700 text-white shadow-sm transition active:scale-90 disabled:bg-fog-200 disabled:from-fog-200 disabled:to-fog-200 disabled:text-ink-400 disabled:shadow-none dark:disabled:bg-neutral-700 dark:disabled:from-neutral-700 dark:disabled:to-neutral-700 dark:disabled:text-neutral-500"
          >
            {editing ? <FiCheck size={19} /> : <FiSend size={18} className="-ml-px mt-px" />}
          </button>
        </div>
      </div>
    </div>
  );
}

export default InputBox;
