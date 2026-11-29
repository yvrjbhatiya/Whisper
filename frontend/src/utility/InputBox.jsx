import { lazy, Suspense, useEffect, useRef, useState } from "react";
import {
  FiSend,
  FiCheck,
  FiEdit2,
  FiX,
  FiSmile,
  FiPaperclip,
  FiImage,
  FiMic,
  FiSquare,
  FiLoader,
} from "react-icons/fi";
import socket from "../socket";
import { notify } from "../lib/notify";
import { API_URL } from "../lib/config";
import { ApiError } from "../lib/api";
const EmojiPicker = lazy(() => import("emoji-picker-react"));
const MAX_FILES = 10,
  MAX_FILE_SIZE = 25 * 1024 * 1024;

function InputBox({
  currentRoom,
  token,
  onLeave,
  editing,
  onCancelEdit,
  onSubmitEdit,
}) {
  const [message, setMessage] = useState(""),
    [files, setFiles] = useState([]),
    [sending, setSending] = useState(false),
    [recording, setRecording] = useState(false),
    [showEmoji, setShowEmoji] = useState(false),
    [pickerTheme, setPickerTheme] = useState("light");
  const composerRef = useRef(null),
    ref = useRef(null),
    fileRef = useRef(null),
    imageRef = useRef(null),
    recorderRef = useRef(null),
    sendRef = useRef(null),
    streamRef = useRef(null),
    chunksRef = useRef([]);
  const resize = () => {
    if (ref.current) {
      ref.current.style.height = "auto";
      ref.current.style.height = `${Math.min(ref.current.scrollHeight, 140)}px`;
    }
  };
  const addFiles = (list) => {
    const picked = Array.from(list || []);
    const large = picked.find((f) => f.size > MAX_FILE_SIZE);
    if (large)
      return notify.error(`“${large.name}” is larger than 25 MB.`, {
        title: "File too large",
        icon: "blocked",
      });
    setFiles((old) => {
      const all = [...old, ...picked].slice(0, MAX_FILES);
      if (all.length < old.length + picked.length)
        notify.info(`You can send up to ${MAX_FILES} attachments at once.`, {
          title: "Attachment limit reached",
        });
      return all;
    });
  };
  useEffect(() => {
    if (!showEmoji) return;
    const close = (e) =>
      composerRef.current &&
      !composerRef.current.contains(e.target) &&
      setShowEmoji(false);
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [showEmoji]);
  useEffect(() => {
    if (editing) {
      setMessage(editing.text);
      requestAnimationFrame(() => {
        resize();
        ref.current?.focus();
      });
    }
  }, [editing]);
  useEffect(
    () => () => streamRef.current?.getTracks().forEach((t) => t.stop()),
    [],
  );
  const record = async () => {
    if (recording) return recorderRef.current?.stop();
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder)
      return notify.error("Try a different browser to record voice messages.", {
        title: "Recording not supported",
        icon: "blocked",
      });
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      chunksRef.current = [];
      const recorder = new MediaRecorder(stream);
      recorderRef.current = recorder;
      recorder.ondataavailable = (e) =>
        e.data.size && chunksRef.current.push(e.data);
      recorder.onstop = () => {
        const type = recorder.mimeType || "audio/webm";
        addFiles([
          new File(
            [new Blob(chunksRef.current, { type })],
            `voice-message-${Date.now()}.${type.includes("ogg") ? "ogg" : "webm"}`,
            { type },
          ),
        ]);
        stream.getTracks().forEach((t) => t.stop());
        setRecording(false);
      };
      recorder.start();
      setRecording(true);
      setShowEmoji(false);
    } catch (error) {
      const noMic = error?.name === "NotFoundError" || error?.name === "OverconstrainedError";
      notify.error(
        noMic
          ? "Connect a microphone and try again."
          : "Allow microphone access in your browser settings to record.",
        { title: noMic ? "No microphone found" : "Microphone blocked", icon: noMic ? "blocked" : "lock" },
      );
    }
  };
  const upload = async (file) => {
    const form = new FormData();
    form.append("file", file);
    let response;
    try {
      response = await fetch(`${API_URL}/api/uploads/attachment`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: form,
      });
    } catch {
      // fetch only throws when no response arrived at all
      throw new ApiError(
        navigator.onLine === false ? "You're offline." : "Can't reach the server.",
        { code: navigator.onLine === false ? "offline" : "network" },
      );
    }
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (response.status === 401) window.dispatchEvent(new Event("whisper:unauthorized"));
      throw new ApiError(data.error || `Could not upload ${file.name}.`, {
        status: response.status,
        code: "http",
      });
    }
    return data.attachment;
  };
  const clear = () => {
    setMessage("");
    setFiles([]);
    setShowEmoji(false);
    if (ref.current) {
      ref.current.style.height = "auto";
      ref.current.focus();
    }
  };
  const send = async () => {
    const text = message.trim();
    if (sending || (!text && !files.length)) return;
    if (editing) {
      if (text && text !== editing.text) onSubmitEdit?.(editing._id, text);
      setMessage("");
      return onCancelEdit?.();
    }
    if (text === "/leave" && !files.length) {
      clear();
      return onLeave?.();
    }
    if (!socket.connected)
      return notify.error("Wait for the connection to come back, then try again.", {
        title: "Can't send right now",
        icon: "offline",
        toastId: "not-connected",
      });
    setSending(true);
    // Uploads can take a while – show progress instead of leaving the user guessing.
    const uploadToast = files.length
      ? notify.loading(files.length > 1 ? `Uploading ${files.length} files…` : `Uploading ${files[0].name}…`, {
          toastId: "uploading",
        })
      : null;
    try {
      socket.emit("sendMessage", {
        message: {
          text,
          room: currentRoom,
          attachments: await Promise.all(files.map(upload)),
        },
      });
      clear();
    } catch (e) {
      // A 401 already triggers the global "session expired" toast.
      if (e.status !== 401)
        notify.fail(e, "Your attachments could not be uploaded.", {
          title: e.code ? undefined : "Upload failed",
          action: { label: "Try again", onClick: () => sendRef.current?.() },
        });
    } finally {
      if (uploadToast) notify.dismiss(uploadToast);
      setSending(false);
    }
  };
  sendRef.current = send; // "Try again" on a failed upload always uses the latest draft
  const enabled = Boolean(message.trim() || files.length) && !sending;
  return (
    <div className="safe-b px-3  pt-2 sm:px-5 ">
      <div className="mx-auto max-w-3xl ">
        <input
          ref={fileRef}
          type="file"
          multiple
          className="hidden"
          onChange={(e) => {
            addFiles(e.target.files);
            e.target.value = "";
          }}
        />
        <input
          ref={imageRef}
          type="file"
          multiple
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            addFiles(e.target.files);
            e.target.value = "";
          }}
        />
        {editing && (
          <div className="mx-3 flex items-center gap-3 rounded-t-2xl border border-b-0 border-iris-600/25 bg-iris-600/10 px-4 pb-4 pt-2.5 text-ink-800 dark:text-neutral-100">
            <FiEdit2 />
            <span className="flex-1 text-sm">Editing message</span>
            <button
              onClick={() => {
                setMessage("");
                onCancelEdit?.();
              }}
            >
              <FiX />
            </button>
          </div>
        )}
        {files.length > 0 && (
          <div className="flex flex-wrap gap-2 rounded-t-2xl border border-b-0 border-fog-200 bg-fog-100 px-3 py-2 dark:border-white/10 dark:bg-black/35">
            {files.map((f, i) => (
              <div
                key={`${f.name}-${i}`}
                className="flex max-w-full items-center gap-2 rounded-lg bg-fog-200 py-1 pl-2 pr-1 text-xs text-ink-800 dark:bg-white/10 dark:text-neutral-100"
              >
                <span className="truncate">
                  {f.name} · {Math.max(1, Math.ceil(f.size / 1024))} KB
                </span>
                <button
                  onClick={() =>
                    setFiles((all) => all.filter((_, n) => n !== i))
                  }
                >
                  <FiX />
                </button>
              </div>
            ))}
          </div>
        )}
        <div
          ref={composerRef}
          className={`relative z-10 flex items-end gap-1.5 rounded-[26px] border bg-fog-100 p-1.5 dark:bg-black/35 ${editing ? "border-iris-500" : "border-fog-200 dark:border-white/10"}`}
        >
          <div className="flex shrink-0 items-center">
            <button
              disabled={!!editing}
              onClick={() => fileRef.current?.click()}
              title="Attach files"
              className="grid h-9 w-8 place-items-center rounded-full text-ink-600 transition hover:bg-fog-200 disabled:opacity-40 dark:text-neutral-300 dark:hover:bg-white/10"
            >
              <FiPaperclip size={17} />
            </button>
            <button
              disabled={!!editing}
              onClick={() => imageRef.current?.click()}
              title="Attach images"
              className="grid h-9 w-8 place-items-center rounded-full text-ink-600 transition hover:bg-fog-200 disabled:opacity-40 dark:text-neutral-300 dark:hover:bg-white/10"
            >
              <FiImage size={17} />
            </button>
            <button
              disabled={!!editing || sending}
              onClick={record}
              title={recording ? "Stop recording" : "Record voice message"}
              className={`grid h-9 w-8 place-items-center rounded-full transition ${recording ? "animate-pulse text-red-500 hover:bg-red-500/10" : "text-ink-600 hover:bg-fog-200 dark:text-neutral-300 dark:hover:bg-white/10"}`}
            >
              {recording ? <FiSquare size={16} /> : <FiMic size={17} />}
            </button>
            <button
              onClick={() => {
                setPickerTheme(
                  document.documentElement.classList.contains("dark")
                    ? "dark"
                    : "light",
                );
                setShowEmoji((x) => !x);
              }}
              title="Insert emoji"
              className="grid h-9 w-8 place-items-center rounded-full text-ink-600 transition hover:bg-fog-200 dark:text-neutral-300 dark:hover:bg-white/10"
            >
              <FiSmile size={18} />
            </button>
          </div>
          {showEmoji && (
            <div className="absolute bottom-full left-0 z-20 mb-3 w-[min(350px,calc(100vw-1.5rem))] overflow-hidden rounded-2xl shadow-2xl">
              <Suspense
                fallback={<div className="h-80 bg-fog-100 dark:bg-black/35" />}
              >
                <EmojiPicker
                  onEmojiClick={({ emoji }) =>
                    setMessage((x) =>
                      x.length + emoji.length <= 2000 ? x + emoji : x,
                    )
                  }
                  theme={pickerTheme}
                  emojiStyle="native"
                  width="100%"
                  height={380}
                  lazyLoadEmojis
                  skinTonesDisabled
                  previewConfig={{ showPreview: false }}
                />
              </Suspense>
            </div>
          )}
          <div className="min-w-0 flex-1">
            <textarea
              ref={ref}
              rows={1}
              maxLength={2000}
              value={message}
              onChange={(e) => {
                setMessage(e.target.value);
                resize();
              }}
              onKeyDown={(e) => {
                if (e.key === "Escape" && editing) {
                  setMessage("");
                  onCancelEdit?.();
                }
                if (
                  e.key === "Enter" &&
                  !e.shiftKey &&
                  !e.nativeEvent.isComposing
                ) {
                  e.preventDefault();
                  send();
                }
              }}
              placeholder={editing ? "Edit your message…" : "Write something…"}
              className="block max-h-[140px] min-h-[38px] w-full resize-none rounded-2xl bg-fog-200/80 px-3 py-2 text-[15px] text-ink-800 placeholder:text-ink-500 outline-none dark:bg-black/30 dark:text-neutral-100 dark:placeholder:text-neutral-400"
            />
          </div>
          <button
            onClick={send}
            disabled={!enabled}
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-gradient-to-br from-iris-500 to-iris-700 text-white disabled:bg-fog-200 disabled:from-fog-200 disabled:to-fog-200 disabled:text-ink-400 dark:disabled:bg-neutral-700 dark:disabled:from-neutral-700 dark:disabled:to-neutral-700 dark:disabled:text-neutral-500"
          >
            {sending ? (
              <FiLoader className="animate-spin" />
            ) : editing ? (
              <FiCheck />
            ) : (
              <FiSend />
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
export default InputBox;