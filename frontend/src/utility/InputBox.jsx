import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import { FiSend, FiCheck, FiEdit2, FiX, FiSmile, FiMic, FiTrash2, FiCornerUpLeft, FiPaperclip, FiClipboard, FiLink } from "react-icons/fi";
import socket from "../socket";
import { notify } from "../lib/notify";
import { Capacitor, registerPlugin } from "@capacitor/core";
import { useConfirm } from "../lib/confirmation";
import Avatar from "./Avatar";
import { apiFetch } from "../lib/api";

const MicrophonePermission = registerPlugin("MicrophonePermission");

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

function InputBox({ currentRoom, clipboard, token, onLeave, editing, onCancelEdit, onSubmitEdit, replying, onCancelReply, onSendMessage, onFileConfirmed, mentionMembers = [], inputRef }) {
  const confirm = useConfirm();
  const [message, setMessage] = useState("");
  const [showEmoji, setShowEmoji] = useState(false);
  const [pickerTheme, setPickerTheme] = useState("light");
  const [pickerHeight, setPickerHeight] = useState(360);
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [slide, setSlide] = useState(0); // negative px while sliding left
  const [fileTransfer, setFileTransfer] = useState(null);
  const [uploadPreview, setUploadPreview] = useState("");
  const [mention, setMention] = useState(null);
  const [linkPreview, setLinkPreview] = useState(null);
  const [previewHiddenUrl, setPreviewHiddenUrl] = useState("");
  const previewRequestRef = useRef(0);
  const updateMention = (value, cursor) => {
    const match = value.slice(0, cursor).match(/(?:^|\s)@([a-zA-Z0-9_.-]*)$/);
    setMention(match && mentionMembers.length ? { query: match[1], start: cursor - match[1].length - 1, end: cursor } : null);
  };
  const selectMention = (member) => {
    if (!mention) return;
    const insert = `@${member.username} `;
    setMessage((value) => value.slice(0, mention.start) + insert + value.slice(mention.end));
    const cursor = mention.start + insert.length;
    setMention(null);
    requestAnimationFrame(() => { textareaRef.current?.focus(); textareaRef.current?.setSelectionRange(cursor, cursor); });
  };
  const mentionMatches = mention ? mentionMembers.filter((member) => `${member.username} ${member.displayName || ""}`.toLowerCase().includes(mention.query.toLowerCase())).slice(0, 6) : [];

  useEffect(() => {
    const requestId = ++previewRequestRef.current;
    const raw = message.match(/https?:\/\/[^\s<>]+/i)?.[0]?.replace(/[.,!?;:)\]}]+$/, "");
    if (!raw || editing || fileTransfer || recording) { setLinkPreview(null); return undefined; }
    let url;
    try { url = new URL(raw); } catch { setLinkPreview(null); return undefined; }
    if (!["http:", "https:"].includes(url.protocol) || raw === previewHiddenUrl) { setLinkPreview(null); return undefined; }
    setLinkPreview({ url: url.href, loading: true });
    const timer = setTimeout(() => {
      apiFetch("/api/messages/link-preview", { method: "POST", token, body: { url: url.href }, timeout: 7000 })
        .then((preview) => { if (previewRequestRef.current === requestId) setLinkPreview({ ...preview, loading: false }); })
        .catch(() => { if (previewRequestRef.current === requestId) setLinkPreview(null); });
    }, 450);
    return () => clearTimeout(timer);
  }, [message, token, editing, fileTransfer, recording, previewHiddenUrl]);

  const composerRef = useRef(null);
  const textareaRef = useRef(null);
  const fileRef = useRef(null);
  const choosingFileRef = useRef(false);
  const uploadInProgressRef = useRef(false);
  const typingTimerRef = useRef(null);
  const lastTypingRef = useRef(0);

  const stopTyping = () => {
    clearTimeout(typingTimerRef.current);
    lastTypingRef.current = 0;
    if (socket.connected && currentRoom) socket.emit("typing", { room: currentRoom, active: false });
  };
  const signalTyping = () => {
    if (!socket.connected || !currentRoom) return;
    const now = Date.now();
    if (!lastTypingRef.current || now - lastTypingRef.current >= 1500) {
      lastTypingRef.current = now;
      socket.emit("typing", { room: currentRoom, active: true });
    }
    clearTimeout(typingTimerRef.current);
    typingTimerRef.current = setTimeout(stopTyping, 3500);
  };

  useEffect(() => {
    const hide = () => { if (document.hidden) stopTyping(); };
    document.addEventListener("visibilitychange", hide);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      stopTyping();
    };
    // The cleanup must use the room that was open when this effect ran.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentRoom]);

  // Recording state lives in refs so pointer handlers never see stale values.
  const recorderRef = useRef(null);
  const streamRef = useRef(null);
  const holdingRef = useRef(false); // finger is still down
  const recordingGenerationRef = useRef(0);
  const startXRef = useRef(0);
  const startedAtRef = useRef(0);
  const cancelledRef = useRef(false);
  const timerRef = useRef(null);
  const roomRef = useRef(currentRoom);
  roomRef.current = currentRoom;

  const hasText = Boolean(message.trim());

  useEffect(() => {
    if (!fileTransfer?.file?.type.startsWith("image/")) { setUploadPreview(""); return undefined; }
    const url = URL.createObjectURL(fileTransfer.file);
    setUploadPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [fileTransfer?.file]);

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
    const generationRef = recordingGenerationRef;
    setShowEmoji(false);
    return () => {
      generationRef.current++;
      holdingRef.current = false;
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
    if (recorderRef.current) return;
    const generation = ++recordingGenerationRef.current;
    const recordingRoom = roomRef.current;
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

    if (Capacitor.getPlatform() === "android") {
      try {
        const current = await MicrophonePermission.checkPermissions();
        if (current.microphone !== "granted") {
          const result = await MicrophonePermission.requestPermissions();
          if (generation !== recordingGenerationRef.current || roomRef.current !== recordingRoom) return;
          holdingRef.current = false;
          if (result.microphone !== "granted") return notify.error("Allow microphone access. If blocked, enable it in app settings.", { title: "Microphone permission needed" });
          return notify.info("Microphone access is ready. Hold the microphone again to record.", { title: "Microphone allowed" });
        }
      } catch {
        if (generation !== recordingGenerationRef.current || roomRef.current !== recordingRoom) return;
        holdingRef.current = false;
        return notify.error("Allow microphone access in Whisper's app settings.", { title: "Microphone unavailable" });
      }
      if (!holdingRef.current || generation !== recordingGenerationRef.current || roomRef.current !== recordingRoom) return;
    }

    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
      });
    } catch (error) {
      if (generation !== recordingGenerationRef.current || roomRef.current !== recordingRoom) return;
      holdingRef.current = false;
      const noMic = error?.name === "NotFoundError" || error?.name === "OverconstrainedError";
      return notify.error(
        noMic
          ? "Connect a microphone and try again."
          : Capacitor.getPlatform() === "android" ? "Allow Microphone in Whisper's app settings, then try again." : "Allow microphone access in your browser settings to record.",
        {
          title: noMic ? "No microphone found" : "Microphone blocked",
          icon: noMic ? "blocked" : "lock",
          toastId: "voice-error",
        },
      );
    }

    // Finger lifted while the permission prompt / mic was starting up.
    if (!holdingRef.current || generation !== recordingGenerationRef.current || roomRef.current !== recordingRoom) {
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
    const chunks = [];

    recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    recorder.onstop = async () => {
      if (recorderRef.current !== recorder) return;
      const elapsed = Date.now() - startedAtRef.current;
      const type = recorder.mimeType || mimeType || "audio/webm";
      const cancelled = cancelledRef.current || generation !== recordingGenerationRef.current || roomRef.current !== recordingRoom;
      const room = recordingRoom;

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
        return notify.error("Voice message not sent. Check your connection.", {
          title: "Can't send right now",
          icon: "offline",
          toastId: "not-connected",
        });
      }

      try {
        const audio = await new Blob(chunks, { type }).arrayBuffer();
        if (!socket.connected) return notify.error("Voice message not sent. Check your connection.", { title: "Can't send right now", icon: "offline", toastId: "not-connected" });
        socket.timeout(30000).emit("sendVoice", { room, audio, mimeType: type, duration: Math.round(elapsed / 1000) }, (error, result) => {
          if (error || !result?.ok) notify.error(result?.error || "Voice message not confirmed. Check the chat before trying again.", { title: "Voice message", toastId: "voice-send-error" });
        });
      } catch { notify.error("Couldn't read the recording. Please try again.", { title: "Recording unavailable" }); }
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

  const chooseFile = async () => {
    if (choosingFileRef.current) return;
    choosingFileRef.current = true;
    const room = roomRef.current;
    try {
      let explained = false;
      try { explained = localStorage.getItem("whisperFileAccessExplained") === "1"; } catch { /* The picker still works without storage. */ }
      if (Capacitor.getPlatform() === "android" && !explained) {
        const accepted = await confirm({ title: "Choose photos or files", description: "Whisper can access only the files you choose to share.", confirmLabel: "Choose file", icon: "file" });
        if (!accepted || roomRef.current !== room) return;
        try { localStorage.setItem("whisperFileAccessExplained", "1"); } catch { /* Explain again if storage is unavailable. */ }
      }
      fileRef.current?.click();
    } finally { choosingFileRef.current = false; }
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
    const text = message.trim();
    if (!text) return;
    stopTyping();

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
    const clientMessageId = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    onSendMessage?.({ text, room: currentRoom, replyToId, clientMessageId }, replying);
    setMessage("");
    setMention(null);
    onCancelReply?.();
    setShowEmoji(false);
    textareaRef.current?.focus();
  };

  const uploadFile = async (transfer) => {
    if (uploadInProgressRef.current) return;
    if (!socket.connected) return notify.error("Wait for the connection to come back, then try again.", { title: "Can't send right now", icon: "offline" });
    uploadInProgressRef.current = true;
    setFileTransfer({ ...transfer, status: "sending" });
    try {
      const bytes = await transfer.file.arrayBuffer();
      const payload = transfer.voice
        ? { room: transfer.room, audio: bytes, mimeType: transfer.file.type, duration: transfer.voice.duration }
        : { room: transfer.room, file: bytes, name: transfer.file.name, mimeType: transfer.file.type, caption: transfer.caption || "", clientMessageId: transfer.id };
      socket.timeout(30000).emit(transfer.voice ? "sendVoice" : "sendAttachment", payload, (error, result) => {
        uploadInProgressRef.current = false;
        if (error || !result?.ok) {
          setFileTransfer({ ...transfer, status: "failed" });
          notify.error(result?.error || (transfer.voice ? "Check the chat before trying again." : "Upload not confirmed. Tap retry."), { title: "File not confirmed" });
          return;
        }
        setFileTransfer(null);
        onFileConfirmed?.(result.message);
      });
    } catch {
      uploadInProgressRef.current = false;
      setFileTransfer({ ...transfer, status: "failed" });
      notify.error("Couldn't read the selected file. Please try again.", { title: "File unavailable" });
    }
  };

  const prepareFile = (file, caption = "", voice = null) => {
    if (!file || fileTransfer || editing || recording) return;
    const allowed = ["image/jpeg", "image/png", "image/webp", "image/gif", "application/pdf", "text/plain"];
    if (!file.size) return notify.error("Choose a file that isn't empty.", { title: "File is empty" });
    if (file.size > 3 * 1024 * 1024) return notify.error("This file exceeds the 3 MB limit. Choose a smaller file.", { title: "File too large" });
    if (!voice && !allowed.includes(file.type)) return notify.error("Choose a JPEG, PNG, WebP, GIF, PDF, or text file.", { title: "File not supported" });
    const id = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    setFileTransfer({ file, room: currentRoom, id, caption, voice, status: "ready" });
    setShowEmoji(false);
  };

  const sendFile = (event) => {
    prepareFile(event.target.files?.[0]);
    event.target.value = "";
  };

  const paste = (event) => {
    const file = event.clipboardData.files?.[0];
    if (!file) return; // Let the text field handle normal paste.
    event.preventDefault();
    prepareFile(file);
  };

  // Buttons must not steal focus from the textarea, or the keyboard flickers/closes.
  const keepFocus = (e) => e.preventDefault();
  const willCancel = slide < -CANCEL_DISTANCE;
  const slideProgress = Math.min(1, Math.abs(slide) / CANCEL_DISTANCE);

  return (
    <div className="shrink-0 select-none bg-[#f2f2f2] page-gutter pt-2 pb-[calc(var(--safe-bottom)+0.75rem)] dark:bg-coal">
      <div className="mx-auto max-w-3xl">
        {mention && mentionMatches.length > 0 && <div role="listbox" aria-label="Group members" className="scroll-thin mb-2 max-h-52 overflow-y-auto rounded-2xl border border-fog-200 bg-white p-1 shadow-lg dark:border-white/10 dark:bg-coal-raised">
          {mentionMatches.map((member) => <button type="button" role="option" aria-selected="false" key={member.id || member._id} onMouseDown={(event) => event.preventDefault()} onClick={() => selectMention(member)} className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left hover:bg-fog-100 dark:hover:bg-white/10"><Avatar avatar={member.avatar} size={32} /><span className="min-w-0"><span className="block truncate text-sm font-semibold">{member.displayName || member.username}</span><span className="block truncate text-xs text-ink-500 dark:text-neutral-400">@{member.username}</span></span></button>)}
        </div>}
        {linkPreview && !linkPreview.loading && !fileTransfer && !editing && <div className="mb-2 flex min-w-0 items-center gap-3 overflow-hidden rounded-xl border border-fog-200 bg-white px-3 py-2 dark:border-white/10 dark:bg-coal-raised"><FiLink className="shrink-0 text-iris-600 dark:text-iris-300" size={17} />{linkPreview.image && <img src={linkPreview.image} alt="" loading="lazy" referrerPolicy="no-referrer" className="h-11 w-11 shrink-0 rounded-lg object-cover" />}<span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">{linkPreview.title || linkPreview.hostname}</span><span className="block truncate text-xs text-ink-500 dark:text-neutral-400">{linkPreview.hostname}{linkPreview.description ? ` · ${linkPreview.description}` : ""}</span></span><button type="button" onMouseDown={keepFocus} onClick={() => { setPreviewHiddenUrl(linkPreview.url); setLinkPreview(null); }} aria-label="Hide link preview" className="grid h-8 w-8 shrink-0 place-items-center rounded-full hover:bg-fog-100 dark:hover:bg-white/10"><FiX size={16} /></button></div>}
        {clipboard.status && <p role="status" className="mb-1 text-center text-xs text-ink-600 dark:text-neutral-300">{clipboard.status}</p>}
        {clipboard.copiedFile && !fileTransfer && !editing && !recording && (
          <div className="mb-2 flex min-w-0 items-center rounded-2xl bg-white px-2 dark:bg-coal-raised">
            <button type="button" className="flex min-h-11 min-w-0 flex-1 items-center gap-2 px-2 text-sm text-iris-600 dark:text-iris-300"
              onClick={() => {
                const { file, caption, voice } = clipboard.copiedFile;
                prepareFile(file, caption, voice);
                clipboard.clearCopy();
              }}>
              <FiClipboard className="shrink-0" />
              <span className="shrink-0 font-semibold">Paste file</span>
              <span className="truncate text-xs text-ink-500 dark:text-neutral-400">{clipboard.copiedFile.file.name}</span>
            </button>
            <button type="button" aria-label="Dismiss copied file" className="grid h-10 w-10 shrink-0 place-items-center" onClick={clipboard.clearCopy}><FiX size={17} /></button>
          </div>
        )}
        {fileTransfer && fileTransfer.room === currentRoom && <div className="mb-2 space-y-2 rounded-xl border border-fog-200 bg-white p-3 text-sm dark:border-white/10 dark:bg-coal-raised">
          <div className="flex items-center gap-3"><span className="relative grid h-11 w-11 shrink-0 place-items-center overflow-hidden rounded-lg bg-fog-100 dark:bg-white/10">{uploadPreview && <img src={uploadPreview} alt="" className="absolute inset-0 h-full w-full object-cover" />}{fileTransfer.status === "sending" && <span className="relative h-8 w-8 animate-spin rounded-full border-2 border-iris-200 border-t-iris-600" />}{!uploadPreview && fileTransfer.status !== "sending" && <FiPaperclip size={20} />}</span><span className="min-w-0 flex-1 truncate">{fileTransfer.file.name}</span>{fileTransfer.status !== "sending" && <button type="button" aria-label="Remove selected file" onClick={() => setFileTransfer(null)} className="grid h-9 w-9 shrink-0 place-items-center rounded-full hover:bg-fog-100 dark:hover:bg-white/10"><FiX size={18} /></button>}</div>
          <div className="flex items-end justify-end gap-2">{!fileTransfer.voice && <textarea rows={1} maxLength={MAX_LENGTH} value={fileTransfer.caption} disabled={fileTransfer.status !== "ready"} onChange={(event) => setFileTransfer((previous) => previous ? { ...previous, caption: event.target.value } : previous)} placeholder="Add a caption (optional)" aria-label="File caption" className="min-h-11 min-w-0 flex-1 resize-y rounded-xl border border-fog-200 bg-fog-50 px-3 py-2.5 text-base text-ink-900 outline-none focus:border-iris-500 disabled:opacity-70 dark:border-white/10 dark:bg-coal dark:text-white" />}{fileTransfer.status === "sending" ? <span role="status" className="px-2 py-3 text-xs text-ink-600 dark:text-neutral-300">Sending…</span> : <button type="button" onClick={() => uploadFile(fileTransfer)} className="min-h-11 shrink-0 rounded-xl bg-iris-600 px-4 font-semibold text-ink-950 hover:bg-iris-500">{fileTransfer.status === "failed" ? "Retry" : "Send"}</button>}</div>
        </div>}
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
            <span className="flex-1 truncate text-sm font-medium">Replying to: {replying.text || (replying.attachment?.id ? (replying.attachment.mimeType?.startsWith("image/") ? "Photo" : replying.attachment.name || "File") : replying.voice?.id ? "Voice message" : "Message")}</span>
            <button type="button" onMouseDown={keepFocus} onClick={onCancelReply} aria-label="Cancel reply" className="grid h-7 w-7 place-items-center rounded-full transition hover:bg-black/5 dark:hover:bg-white/10"><FiX size={16} /></button>
          </div>
        )}

        <div className="flex items-end gap-2">
          {/* Left: the pill */}
          <div
            ref={composerRef}
            className={`relative flex min-w-0 flex-1 items-end rounded-[26px] border bg-white p-1 shadow-sm transition-colors dark:bg-coal-input ${
              editing
                ? "border-iris-500"
                : recording
                  ? "border-red-400/60"
                  : "border-fog-200 focus-within:border-iris-400 dark:border-white/10 dark:focus-within:border-white/25"
            }`}
          >
            {showEmoji && !recording && (
              <div className="absolute bottom-full left-0 z-20 mb-2 w-[min(350px,calc(100vw-var(--page-gutter)-var(--page-gutter)))] overflow-hidden rounded-2xl shadow-2xl ring-1 ring-black/5 dark:ring-white/10">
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
                <span className="w-11 shrink-0 text-[0.9375rem] font-medium tabular-nums text-ink-900 dark:text-neutral-100">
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
                <button type="button" disabled={Boolean(fileTransfer || editing)} onMouseDown={keepFocus} onClick={chooseFile} aria-label="Attach photo or file" title="Attach photo or file" className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-ink-600 transition active:scale-90 hover:bg-fog-100 disabled:opacity-40 dark:text-neutral-300 dark:hover:bg-white/10"><FiPaperclip size={20} /></button>

                <textarea
                  ref={(node) => { textareaRef.current = node; if (inputRef) inputRef.current = node; }}
                  rows={1}
                  maxLength={MAX_LENGTH}
                  value={message}
                  enterKeyHint="send"
                  autoComplete="off"
                  onChange={(e) => { setMessage(e.target.value); updateMention(e.target.value, e.target.selectionStart); signalTyping(); }}
                  onSelect={(e) => updateMention(e.currentTarget.value, e.currentTarget.selectionStart)}
                  onPaste={paste}
                  onFocus={() => { setShowEmoji(false); signalTyping(); }}
                  onBlur={stopTyping}
                  onKeyDown={(e) => {
                    if (e.key === "Escape" && mention) { e.preventDefault(); setMention(null); return; }
                    if (e.key === "Escape" && editing) resetEditing();
                    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      send();
                    }
                  }}
                  placeholder={editing ? "Edit your message…" : "Message"}
                  aria-label="Message"
                  // 16px stops iOS Safari from zooming the page when the field is focused
                  className="scroll-thin block max-h-[140px] min-h-[40px] min-w-0 flex-1 resize-none select-text overflow-y-auto bg-transparent px-1.5 py-2.5 text-[1rem] leading-5 text-ink-900 outline-none placeholder:text-ink-500 dark:text-neutral-100 dark:placeholder:text-neutral-400"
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
              disabled={!hasText}
              aria-label={editing ? "Save edit" : "Send message"}
              className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-gradient-to-br from-iris-500 to-iris-700 text-white shadow-md transition active:scale-90 disabled:bg-fog-200 disabled:from-fog-200 disabled:to-fog-200 disabled:text-ink-400 disabled:shadow-none dark:disabled:bg-neutral-700 dark:disabled:from-neutral-700 dark:disabled:to-neutral-700 dark:disabled:text-neutral-500"
            >
              {editing ? <FiCheck size={21} /> : <FiSend size={20} className="-ml-px mt-px" />}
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
