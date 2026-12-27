import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import { FiSend, FiCheck, FiEdit2, FiX, FiSmile, FiMic, FiTrash2, FiCornerUpLeft, FiPaperclip, FiClipboard, FiLink, FiCamera, FiImage, FiFileText, FiCrop, FiType, FiPlus } from "react-icons/fi";
import { BsKeyboard } from "react-icons/bs";
import socket from "../socket";
import { notify } from "../lib/notify";
import { Capacitor, registerPlugin } from "@capacitor/core";
import { Keyboard } from "@capacitor/keyboard";
import { useConfirm } from "../lib/confirmation";
import Avatar from "./Avatar";
import { apiFetch } from "../lib/api";
import { newOperationId } from "../lib/outbox";

const MicrophonePermission = registerPlugin("MicrophonePermission");

const EmojiPicker = lazy(() => import("emoji-picker-react"));

const MAX_LENGTH = 2000;
const MAX_HEIGHT = 140;
const MAX_RECORD_SECONDS = 120;
const MIN_RECORD_MS = 700;
const CANCEL_DISTANCE = 90;
const MAX_UPLOAD_BYTES = 3 * 1024 * 1024;

const canvasBlob = (canvas, quality) => new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));

async function compressCameraImage(file) {
  if (!file) return file;
  const supportedTypes = ["image/jpeg", "image/png", "image/webp"];
  if (!supportedTypes.includes(file.type)) return file;
  let bitmap;
  let objectUrl;
  try {
    if (typeof createImageBitmap === "function") bitmap = await createImageBitmap(file);
    else {
      objectUrl = URL.createObjectURL(file);
      const image = new Image();
      image.src = objectUrl;
      await image.decode();
      bitmap = image;
    }
    if (bitmap.width * bitmap.height > 25000000) throw new Error("Choose a photo under 25 megapixels.");
    const canvas = document.createElement("canvas");
    let scale = Math.min(1, 2048 / Math.max(bitmap.width, bitmap.height));
    if (scale === 1 && file.size < MAX_UPLOAD_BYTES) return file;
    let blob = null;
    for (let attempt = 0; attempt < 12; attempt += 1) {
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const context = canvas.getContext("2d", { alpha: false });
      if (!context) throw new Error("Image compression is unavailable on this device.");
      context.fillStyle = "#fff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const quality = Math.max(0.42, 0.86 - attempt * 0.055);
      blob = await canvasBlob(canvas, quality);
      if (blob && blob.size < MAX_UPLOAD_BYTES) break;
      scale *= 0.78;
    }
    if (!blob || blob.size >= MAX_UPLOAD_BYTES) throw new Error("This photo could not be compressed below 3 MB. Try a smaller photo.");
    const baseName = file.name.replace(/\.[^.]+$/, "") || "camera-photo";
    return new File([blob], `${baseName}.jpg`, { type: "image/jpeg", lastModified: Date.now() });
  } finally {
    bitmap?.close?.();
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  }
}

async function compressSelectedFiles(files, preserveOriginal = false) {
  const prepared = [];
  for (const file of files) {
    if (!preserveOriginal && file.type === "image/jpeg") {
      prepared.push({ file: await compressCameraImage(file) });
      continue;
    }
    if (file.size < MAX_UPLOAD_BYTES) {
      prepared.push({ file });
      continue;
    }
    if (!["application/pdf", "text/plain"].includes(file.type))
      throw new Error("Choose an original image, GIF or video under 3 MB.");
    if (typeof CompressionStream === "undefined" || !file.stream) {
      throw new Error("This file can't be compressed on this device. Choose a smaller file.");
    }
    if (file.size > 15 * 1024 * 1024) throw new Error("Choose a file up to 15 MB before compression.");
    const compressed = await new Response(file.stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer();
    if (compressed.byteLength >= MAX_UPLOAD_BYTES) {
      throw new Error("This file can't be reduced below 3 MB without changing its contents. Choose a smaller file.");
    }
    prepared.push({ file, uploadFile: new File([compressed], file.name, { type: "application/gzip", lastModified: file.lastModified }), encoding: "gzip" });
  }
  return prepared;
}

async function applyCameraEdits(file, { crop, overlayText }) {
  let bitmap;
  let objectUrl;
  try {
    if (typeof createImageBitmap === "function") bitmap = await createImageBitmap(file);
    else {
      objectUrl = URL.createObjectURL(file);
      const image = new Image();
      image.src = objectUrl;
      await image.decode();
      bitmap = image;
    }
    const sourceSize = crop ? Math.min(bitmap.width, bitmap.height) : 0;
    const sourceX = crop ? Math.round((bitmap.width - sourceSize) / 2) : 0;
    const sourceY = crop ? Math.round((bitmap.height - sourceSize) / 2) : 0;
    const width = crop ? sourceSize : bitmap.width;
    const height = crop ? sourceSize : bitmap.height;
    const scale = Math.min(1, 2560 / Math.max(width, height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext("2d", { alpha: false });
    if (!context) throw new Error("Photo editing is unavailable on this device.");
    context.drawImage(bitmap, sourceX, sourceY, width, height, 0, 0, canvas.width, canvas.height);
    const text = String(overlayText || "").trim();
    if (text) {
      const fontSize = Math.max(24, Math.min(64, Math.round(canvas.width * 0.065)));
      context.font = `700 ${fontSize}px system-ui, sans-serif`;
      context.textAlign = "center";
      context.textBaseline = "middle";
      context.lineWidth = Math.max(3, Math.round(fontSize / 8));
      context.strokeStyle = "rgba(0,0,0,.7)";
      context.fillStyle = "#fff";
      const lines = text.split(/\n/).slice(0, 4);
      const lineHeight = fontSize * 1.2;
      const startY = canvas.height * 0.82 - ((lines.length - 1) * lineHeight) / 2;
      lines.forEach((line, index) => {
        const fitted = line.slice(0, 80);
        const y = startY + index * lineHeight;
        context.strokeText(fitted, canvas.width / 2, y, canvas.width * 0.9);
        context.fillText(fitted, canvas.width / 2, y, canvas.width * 0.9);
      });
    }
    const blob = await canvasBlob(canvas, 0.86);
    if (!blob) throw new Error("Could not prepare this photo.");
    const name = file.name.replace(/\.[^.]+$/, "") || "camera-photo";
    return compressCameraImage(new File([blob], `${name}.jpg`, { type: "image/jpeg", lastModified: Date.now() }));
  } finally {
    bitmap?.close?.();
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  }
}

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

function InputBox({ currentRoom, clipboard, token, onLeave, editing, onCancelEdit, onSubmitEdit, replying, onCancelReply, onSendMessage, onSendMedia, mentionMembers = [], inputRef }) {
  const confirm = useConfirm();
  const mobileMultiline = Capacitor.isNativePlatform() || (typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches);
  const [message, setMessage] = useState("");
  const [showEmoji, setShowEmoji] = useState(false);
  const [pickerMode, setPickerMode] = useState("emoji");
  const [showAttachments, setShowAttachments] = useState(false);
  const [pickerTheme, setPickerTheme] = useState("light");
  const [pickerHeight, setPickerHeight] = useState(360);
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [slide, setSlide] = useState(0);
  const [fileTransfer, setFileTransfer] = useState(null);
  const [preparingFiles, setPreparingFiles] = useState(false);
  const [cameraEdit, setCameraEdit] = useState(null);
  const [cameraPreviewUrl, setCameraPreviewUrl] = useState("");
  const [cameraTextOpen, setCameraTextOpen] = useState(false);
  const [mediaPreviewIndex, setMediaPreviewIndex] = useState(0);
  const [uploadPreview, setUploadPreview] = useState("");
  const [uploadPreviewItems, setUploadPreviewItems] = useState([]);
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

  const previewCandidate = message.match(/https?:\/\/[^\s<>]+/i)?.[0]?.replace(/[.,!?;:)\]}]+$/, "");
  useEffect(() => {
    const requestId = ++previewRequestRef.current;
    if (!previewCandidate || editing || fileTransfer || recording) { setLinkPreview(null); return undefined; }
    let url;
    try { url = new URL(previewCandidate); } catch { setLinkPreview(null); return undefined; }
    url.hash = "";
    if (!["http:", "https:"].includes(url.protocol) || url.href === previewHiddenUrl) { setLinkPreview(null); return undefined; }
    const controller = new AbortController();
    setLinkPreview({ url: url.href, loading: true });
    const timer = setTimeout(() => {
      apiFetch("/api/messages/link-preview", { method: "POST", token, body: { url: url.href }, timeout: 7000, signal: controller.signal })
        .then((preview) => { if (!controller.signal.aborted && previewRequestRef.current === requestId) setLinkPreview({ ...preview, loading: false }); })
        .catch(() => { if (!controller.signal.aborted && previewRequestRef.current === requestId) setLinkPreview(null); });
    }, 450);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [previewCandidate, token, editing, fileTransfer, recording, previewHiddenUrl]);

  const composerRef = useRef(null);
  const textareaRef = useRef(null);
  const galleryRef = useRef(null);
  const gifRef = useRef(null);
  const documentRef = useRef(null);
  const cameraRef = useRef(null);
  const choosingFileRef = useRef(false);
  const uploadInProgressRef = useRef(false);
  const sendInProgressRef = useRef(false);
  const cameraSendingRef = useRef(false);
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentRoom]);

  const recorderRef = useRef(null);
  const streamRef = useRef(null);
  const holdingRef = useRef(false);
  const recordingGenerationRef = useRef(0);
  const startXRef = useRef(0);
  const startedAtRef = useRef(0);
  const cancelledRef = useRef(false);
  const timerRef = useRef(null);
  const roomRef = useRef(currentRoom);
  roomRef.current = currentRoom;

  const hasText = Boolean(message.trim());
  const hasImagePreview = Boolean(fileTransfer?.items?.some((item) => item.file.type.startsWith("image/")) && fileTransfer.status !== "sending");

  useEffect(() => {
    const files = fileTransfer?.items?.map((item) => item.file) || (fileTransfer?.file ? [fileTransfer.file] : []);
    const imageFiles = files.map((file, index) => ({ file, index })).filter(({ file }) => file.type.startsWith("image/"));
    const previews = imageFiles.map(({ file, index }) => ({ index, name: file.name, url: URL.createObjectURL(file) }));
    setUploadPreviewItems(previews);
    setUploadPreview(previews[0]?.url || "");
    return () => previews.forEach((preview) => URL.revokeObjectURL(preview.url));
  }, [fileTransfer?.items, fileTransfer?.file]);

  useEffect(() => {
    if (!cameraEdit?.file) { setCameraPreviewUrl(""); return undefined; }
    const url = URL.createObjectURL(cameraEdit.file);
    setCameraPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [cameraEdit?.file]);

  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, MAX_HEIGHT)}px`;
  }, [message, recording]);

  useEffect(() => {
    if (!showEmoji && !showAttachments) return;
    const close = (e) => {
      if (composerRef.current && !composerRef.current.contains(e.target)) {
        setShowEmoji(false);
        setShowAttachments(false);
      }
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [showEmoji, showAttachments]);

  useEffect(() => {
    if (!showEmoji && !showAttachments) return undefined;
    const closePicker = () => {
      setShowEmoji(false);
      setShowAttachments(false);
    };
    window.__whisperCloseComposerPicker = closePicker;
    return () => {
      if (window.__whisperCloseComposerPicker === closePicker) delete window.__whisperCloseComposerPicker;
    };
  }, [showEmoji, showAttachments]);

  useEffect(() => {
    if (!cameraEdit && !hasImagePreview) return undefined;
    const closePreview = () => {
      if (cameraEdit) {
        setCameraEdit(null);
        setCameraTextOpen(false);
      } else setFileTransfer(null);
    };
    window.__whisperCloseMediaPreview = closePreview;
    return () => {
      if (window.__whisperCloseMediaPreview === closePreview) delete window.__whisperCloseMediaPreview;
    };
  }, [cameraEdit, hasImagePreview]);

  useEffect(() => {
    if (!editing) return;
    setMessage(editing.text);
    requestAnimationFrame(() => textareaRef.current?.focus());
  }, [editing]);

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
      /* empty */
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
      /* empty */
    }
  };

  const startRecording = async (pointerId, target) => {
    if (recorderRef.current || fileTransfer || uploadInProgressRef.current) return;
    const generation = ++recordingGenerationRef.current;
    const recordingRoom = roomRef.current;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      return notify.error("Try a different browser to record voice messages.", {
        title: "Recording not supported",
        icon: "blocked",
        toastId: "voice-unsupported",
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
      const file = new File(chunks, "Voice message", { type });
      if (!(await onSendMedia(room, [{ file, id: newOperationId(), command: {
        kind: "voice", mimeType: type, duration: Math.round(elapsed / 1000),
      } }])) && roomRef.current === room && generation === recordingGenerationRef.current) {
        prepareFile(file, "", { duration: Math.round(elapsed / 1000) });
      }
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
      if (elapsed >= MAX_RECORD_SECONDS) finishRecording(true);
    }, 200);

    try {
      target.setPointerCapture(pointerId);
    } catch {
      /* empty */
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
    if (!recorderRef.current) return;
    const dx = e.clientX - startXRef.current;
    finishRecording(dx > -CANCEL_DISTANCE);
  };

  const onMicCancel = () => {
    holdingRef.current = false;
    if (recorderRef.current) finishRecording(false);
  };

  const toggleEmoji = async () => {
    if (showEmoji) {
      setShowEmoji(false);
      requestAnimationFrame(() => textareaRef.current?.focus());
      if (Capacitor.isNativePlatform()) Keyboard.show().catch(() => {});
      return;
    }
    setShowAttachments(false);
    setPickerMode("emoji");
    setPickerTheme(document.documentElement.classList.contains("dark") ? "dark" : "light");
    const viewport = Math.max(window.innerHeight, window.screen?.availHeight || 0);
    setPickerHeight(Math.max(280, Math.min(640, Math.round(viewport * 0.46))));
    textareaRef.current?.blur();
    if (Capacitor.isNativePlatform()) Keyboard.hide().catch(() => {});
    setShowEmoji(true);
  };

  const toggleAttachments = async () => {
    setShowEmoji(false);
    if (showAttachments) { setShowAttachments(false); return; }
    const viewport = Math.max(window.innerHeight, window.screen?.availHeight || 0);
    setPickerHeight(Math.max(280, Math.min(640, Math.round(viewport * 0.46))));
    textareaRef.current?.blur();
    if (Capacitor.isNativePlatform()) Keyboard.hide().catch(() => {});
    setShowAttachments(true);
  };

  const chooseFile = async (targetRef, isCamera = false) => {
    if (choosingFileRef.current) return;
    choosingFileRef.current = true;
    const room = roomRef.current;
    try {
      let explained = false;
      try { explained = localStorage.getItem("whisperFileAccessExplained") === "1"; } catch { /* empty */ }
      if (Capacitor.getPlatform() === "android" && !explained) {
        const accepted = await confirm({ title: isCamera ? "Open camera" : "Choose photos or files", description: isCamera ? "Whisper uses the camera only to capture a photo you choose to send." : "Whisper can access only the files you choose to share.", confirmLabel: isCamera ? "Open camera" : "Choose file", icon: isCamera ? "camera" : "file" });
        if (!accepted || roomRef.current !== room) return;
        try { localStorage.setItem("whisperFileAccessExplained", "1"); } catch { /* empty */ }
      }
      setShowEmoji(false);
      setShowAttachments(false);
      targetRef.current?.click();
    } finally { choosingFileRef.current = false; }
  };

  const sendCameraFile = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      const compressed = await compressCameraImage(file);
      setCameraEdit({ file: compressed, caption: "", overlayText: "", crop: false });
      setCameraTextOpen(false);
    } catch (error) {
      notify.error(error?.message || "Could not prepare this photo. Try again.", { title: "Camera photo not ready" });
    }
  };

  const sendCameraEdit = async () => {
    if (!cameraEdit || cameraSendingRef.current || uploadInProgressRef.current) return;
    cameraSendingRef.current = true;
    try {
      const photo = await applyCameraEdits(cameraEdit.file, cameraEdit);
      if (roomRef.current !== currentRoom) return;
      const id = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const transfer = { file: photo, items: [{ file: photo, id }], room: currentRoom, id, caption: cameraEdit.caption, voice: null, status: "ready" };
      setFileTransfer(transfer);
      setCameraEdit(null);
      await uploadFile(transfer);
    } catch (error) {
      notify.error(error?.message || "Could not prepare this photo. Try again.", { title: "Photo not ready" });
    } finally { cameraSendingRef.current = false; }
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

  const sendText = async (text, edit) => {
    if (!text || sendInProgressRef.current) return;
    const room = roomRef.current;
    const draft = message;
    sendInProgressRef.current = true;
    try {
      const saved = edit
        ? text === edit.text || await onSubmitEdit(edit, text)
        : await onSendMessage(text, replying);
      if (!saved || roomRef.current !== room) return;
      if (edit && text === edit.text) return resetEditing();
      setMessage((current) => current === draft ? "" : current);
      setMention(null);
      setShowEmoji(false);
      if (edit) onCancelEdit?.();
      else onCancelReply?.();
      textareaRef.current?.focus();
    } finally { sendInProgressRef.current = false; }
  };

  const send = () => {
    stopTyping();
    const text = message.trim();
    if (!editing && text === "/leave") {
      setMessage("");
      return onLeave?.();
    }
    return sendText(text, editing);
  };

  const sendSticker = (emoji) => sendText(emoji);

  const uploadFile = async (transfer) => {
    if (uploadInProgressRef.current) return;
    uploadInProgressRef.current = true;
    const items = transfer.items?.length ? transfer.items : [{ file: transfer.file, id: transfer.id }];
    const mediaGroupId = items.length > 1 ? (transfer.mediaGroupId || newOperationId()) : undefined;
    setFileTransfer({ ...transfer, mediaGroupId, status: "sending" });
    try {
      const saved = await onSendMedia(transfer.room, items.map((item, index) => ({
        id: item.id, file: item.file, wireFile: item.uploadFile,
        command: transfer.voice
          ? { kind: "voice", encoding: item.encoding, mimeType: item.file.type, duration: transfer.voice.duration }
          : { kind: "attachment", encoding: item.encoding, mimeType: item.file.type, name: item.file.name,
            text: index === 0 ? transfer.caption || "" : "", mediaGroupId },
      })));
      setFileTransfer((current) => current?.id !== transfer.id ? current :
        saved ? null : { ...current, status: "failed" });
    } finally { uploadInProgressRef.current = false; }
  };

  const prepareFiles = async (files, caption = "", voice = null, preserveOriginal = false) => {
    if (fileTransfer || editing || recording || preparingFiles) return;
    const allowed = ["image/jpeg", "image/png", "image/webp", "image/gif", "video/mp4", "video/webm", "application/pdf", "text/plain"];
    const selected = (files || []).filter(Boolean);
    if (!selected.length || fileTransfer || editing || recording) return;
    if (selected.length > 10) return notify.error("Choose up to 10 items at once.", { title: "Too many files" });
    const empty = selected.find((file) => !file.size);
    if (empty) return notify.error("Choose files that aren't empty.", { title: "File is empty" });
    if (!voice && selected.some((file) => !allowed.includes(file.type))) return notify.error("Choose JPEG, PNG, WebP, GIF, MP4, WebM, PDF, or text files.", { title: "File not supported" });
    const room = roomRef.current;
    setPreparingFiles(true);
    try {
      const prepared = await compressSelectedFiles(selected, preserveOriginal);
      if (roomRef.current !== room) return;
      const items = prepared.map((item) => ({ ...item, id: globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}` }));
      setFileTransfer({ file: items[0].file, items, room, id: items[0].id, caption, voice, status: "ready" });
    } catch (error) {
      notify.error(error?.message || "Couldn't prepare these files. Please try again.", { title: "File not ready" });
    } finally {
      setPreparingFiles(false);
    }
    setShowEmoji(false);
  };

  const prepareFile = (file, caption = "", voice = null) => prepareFiles(file ? [file] : [], caption, voice);

  const sendFile = async (event) => {
    const preserveOriginal = event.target === documentRef.current;
    const selected = Array.from(event.target.files || []);
    if (fileTransfer && selected.length && fileTransfer.status !== "sending") {
      const current = fileTransfer.items || [{ file: fileTransfer.file, id: fileTransfer.id }];
      const allowed = ["image/jpeg", "image/png", "image/webp", "image/gif", "video/mp4", "video/webm", "application/pdf", "text/plain"];
      const combined = [...current, ...selected];
      if (combined.length > 10) notify.error("Choose up to 10 items at once.", { title: "Too many files" });
      else if (selected.some((file) => !file.size || !allowed.includes(file.type))) notify.error("Choose supported, non-empty files.", { title: "File not supported" });
      else {
        setPreparingFiles(true);
        try {
          const prepared = await compressSelectedFiles(selected, preserveOriginal);
          const items = [...current, ...prepared.map((item) => ({ ...item, id: globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}` }))];
          setFileTransfer((previous) => previous?.id === fileTransfer.id && previous.status !== "sending"
            ? { ...previous, items } : previous);
        } catch (error) {
          notify.error(error?.message || "Couldn't prepare these files. Please try again.", { title: "File not ready" });
        } finally {
          setPreparingFiles(false);
        }
      }
    } else prepareFiles(selected, "", null, preserveOriginal);
    event.target.value = "";
  };

  const paste = (event) => {
    const file = event.clipboardData.files?.[0];
    if (!file) return;
    event.preventDefault();
    prepareFile(file);
  };

  const keepFocus = (e) => e.preventDefault();
  const willCancel = slide < -CANCEL_DISTANCE;
  const slideProgress = Math.min(1, Math.abs(slide) / CANCEL_DISTANCE);
  const selectedMedia = fileTransfer?.items?.[mediaPreviewIndex] || fileTransfer?.items?.[0];
  const selectedPreview = uploadPreviewItems.find((item) => item.index === mediaPreviewIndex) || uploadPreviewItems[0];

  return (
    <div className="shrink-0 select-none bg-[#f2f2f2] page-gutter pt-2 pb-[calc(var(--safe-bottom)+0.75rem)] dark:bg-coal">
      <div className="mx-auto max-w-3xl">
        {preparingFiles && <div role="status" className="mb-2 flex items-center gap-2 px-2 text-xs text-ink-600 dark:text-neutral-300"><span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current/25 border-t-current" />Preparing media…</div>}
        {cameraEdit && <div role="dialog" aria-modal="true" aria-label="Photo preview" className="fixed inset-0 z-[100] flex flex-col bg-[#08090a] text-white">
          <div className="flex items-center justify-between gap-2 px-4 pt-[calc(var(--safe-top)+0.75rem)]">
            <button type="button" onClick={() => { setCameraEdit(null); setCameraTextOpen(false); }} aria-label="Close photo preview" className="grid h-11 w-11 place-items-center rounded-full bg-white/10"><FiX size={23} /></button>
            <div className="flex items-center gap-2">
              <button type="button" onClick={() => setCameraEdit((previous) => previous ? { ...previous, crop: !previous.crop } : previous)} aria-pressed={cameraEdit.crop} aria-label="Crop photo to square" title="Crop to square" className={`grid h-11 w-11 place-items-center rounded-full ${cameraEdit.crop ? "bg-iris-600" : "bg-white/10"}`}><FiCrop size={20} /></button>
              <button type="button" onClick={() => setCameraTextOpen((open) => !open)} aria-pressed={cameraTextOpen} aria-label="Add text to photo" title="Add text" className={`grid h-11 w-11 place-items-center rounded-full ${cameraTextOpen ? "bg-iris-600" : "bg-white/10"}`}><FiType size={20} /></button>
            </div>
          </div>
          <div className="relative flex min-h-0 flex-1 items-center justify-center px-4 py-5">
            {cameraPreviewUrl && <div className={cameraEdit.crop ? "aspect-square w-[min(86vw,58vh)] overflow-hidden rounded-lg" : "flex max-h-full max-w-full items-center justify-center"}><img src={cameraPreviewUrl} alt="Photo to send" className={cameraEdit.crop ? "h-full w-full object-cover" : "max-h-full max-w-full rounded-lg object-contain"} /></div>}
            {cameraEdit.overlayText && <span className="pointer-events-none absolute bottom-12 left-6 right-6 whitespace-pre-wrap break-words text-center text-2xl font-bold text-white [text-shadow:0_2px_5px_rgba(0,0,0,.9)]">{cameraEdit.overlayText}</span>}
          </div>
          {cameraTextOpen && <div className="px-4 pb-2"><input autoFocus value={cameraEdit.overlayText} onChange={(event) => setCameraEdit((previous) => previous ? { ...previous, overlayText: event.target.value } : previous)} placeholder="Add text to photo" aria-label="Text on photo" className="min-h-12 w-full rounded-2xl border border-white/15 bg-white/10 px-4 text-base text-white outline-none placeholder:text-white/55 focus:border-iris-400" /></div>}
          <div className="flex items-center gap-3 border-t border-white/10 bg-black/30 px-4 py-3 pb-[calc(var(--safe-bottom)+0.75rem)]">
            <textarea rows={1} maxLength={MAX_LENGTH} value={cameraEdit.caption} onChange={(event) => setCameraEdit((previous) => previous ? { ...previous, caption: event.target.value } : previous)} placeholder="Add a caption" aria-label="Photo caption" className="min-h-12 min-w-0 flex-1 resize-none rounded-2xl bg-white/10 px-4 py-3 text-base text-white outline-none placeholder:text-white/55" />
            <button type="button" onClick={sendCameraEdit} aria-label="Send photo" title="Send photo" className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-iris-500 text-[#101820]"><FiSend size={20} /></button>
          </div>
        </div>}
        {hasImagePreview && fileTransfer && <div role="dialog" aria-modal="true" aria-label="Media preview" className="fixed inset-0 z-[95] flex flex-col bg-[#08090a] text-white">
          <div className="flex items-center justify-between gap-3 px-4 pt-[calc(var(--safe-top)+0.75rem)]">
            <button type="button" onClick={() => { setFileTransfer(null); setMediaPreviewIndex(0); }} aria-label="Close media preview" className="grid h-11 w-11 place-items-center rounded-full bg-white/10"><FiX size={23} /></button>
            <span className="text-sm font-medium text-white/75">{mediaPreviewIndex + 1} of {fileTransfer.items.length}</span>
            <button type="button" onMouseDown={keepFocus} onClick={() => chooseFile(galleryRef)} aria-label="Add more photos or GIFs" title="Add more" className="grid h-11 w-11 place-items-center rounded-full bg-white/10"><FiPlus size={22} /></button>
          </div>
          <div className="relative flex min-h-0 flex-1 items-center justify-center px-4 py-4">
            {selectedPreview && <img src={selectedPreview.url} alt={selectedMedia?.file.name || "Selected media"} className="max-h-full max-w-full rounded-xl object-contain" />}
          </div>
          <div className="flex items-center gap-2 overflow-x-auto border-t border-white/10 px-4 py-2">
            {fileTransfer.items.map((item, index) => {
              const preview = uploadPreviewItems.find((entry) => entry.index === index);
              return <div key={item.id} className="relative h-14 w-14 shrink-0">
                <button type="button" onClick={() => setMediaPreviewIndex(index)} aria-label={`Preview ${item.file.name}`} aria-pressed={index === mediaPreviewIndex} className={`h-full w-full overflow-hidden rounded-lg border-2 ${index === mediaPreviewIndex ? "border-iris-400" : "border-transparent opacity-70"}`}>
                  {preview ? <img src={preview.url} alt="" className="h-full w-full object-cover" /> : <span className="grid h-full w-full place-items-center bg-white/10"><FiFileText size={20} /></span>}
                </button>
                {fileTransfer.status !== "sending" && <button type="button" onClick={() => setFileTransfer((previous) => { if (!previous) return null; const items = previous.items.filter((_, itemIndex) => itemIndex !== index); return items.length ? { ...previous, items, file: items[0].file, id: items[0].id, nextIndex: 0 } : null; })} aria-label={`Remove ${item.file.name}`} className="absolute -right-1 -top-1 grid h-5 w-5 place-items-center rounded-full bg-black/80 text-white"><FiX size={12} /></button>}
              </div>;
            })}
          </div>
          <div className="flex items-center gap-3 border-t border-white/10 bg-black/30 px-4 py-3 pb-[calc(var(--safe-bottom)+0.75rem)]">
            <textarea rows={1} maxLength={MAX_LENGTH} value={fileTransfer.caption} onChange={(event) => setFileTransfer((previous) => previous ? { ...previous, caption: event.target.value } : previous)} placeholder="Add a caption" aria-label="Media caption" className="min-h-12 min-w-0 flex-1 resize-none rounded-2xl bg-white/10 px-4 py-3 text-base text-white outline-none placeholder:text-white/55" />
            <button type="button" onClick={() => uploadFile(fileTransfer)} aria-label="Send selected media" title="Send" className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-iris-500 text-[#101820]"><FiSend size={20} /></button>
          </div>
        </div>}
        {mention && mentionMatches.length > 0 && <div role="listbox" aria-label="Group members" className="scroll-thin mb-2 max-h-52 overflow-y-auto rounded-2xl border border-fog-200 bg-white p-1 shadow-lg dark:border-white/10 dark:bg-coal-raised">
          {mentionMatches.map((member) => <button type="button" role="option" aria-selected="false" key={member.id || member._id} onMouseDown={(event) => event.preventDefault()} onClick={() => selectMention(member)} className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left hover:bg-fog-100 dark:hover:bg-white/10"><Avatar avatar={member.avatar} size={32} /><span className="min-w-0"><span className="block truncate text-sm font-semibold">{member.displayName || member.username}</span><span className="block truncate text-xs text-ink-500 dark:text-neutral-400">@{member.username}</span></span></button>)}
        </div>}
        {linkPreview && !linkPreview.loading && !fileTransfer && !editing && <div className="mb-2 flex min-w-0 items-center gap-3 overflow-hidden rounded-xl border border-fog-200 bg-white px-3 py-2 dark:border-white/10 dark:bg-coal-raised"><FiLink className="shrink-0 text-iris-600 dark:text-iris-300" size={17} /><span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">{linkPreview.title || linkPreview.hostname}</span><span className="block truncate text-xs text-ink-500 dark:text-neutral-400">{linkPreview.hostname}{linkPreview.description ? ` · ${linkPreview.description}` : ""}</span></span><button type="button" onMouseDown={keepFocus} onClick={() => { setPreviewHiddenUrl(linkPreview.url); setLinkPreview(null); }} aria-label="Hide link preview" className="grid h-8 w-8 shrink-0 place-items-center rounded-full hover:bg-fog-100 dark:hover:bg-white/10"><FiX size={16} /></button></div>}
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
        {fileTransfer && fileTransfer.room === currentRoom && !hasImagePreview && <div className="mb-2 w-full min-w-0 space-y-2 rounded-xl border border-fog-200 bg-white p-2.5 text-sm dark:border-white/10 dark:bg-coal-raised sm:p-3">
          <div className="flex min-w-0 items-center gap-3">
            <span className="relative grid h-12 w-12 shrink-0 place-items-center overflow-hidden rounded-lg bg-fog-100 dark:bg-white/10">
              {uploadPreview && <img src={uploadPreview} alt="" className="absolute inset-0 h-full w-full object-cover" />}
              {fileTransfer.status === "sending" && <span role="status" aria-label="Sending file" className="absolute inset-0 m-auto h-8 w-8 animate-spin rounded-full border-[3px] border-white/45 border-t-iris-300 shadow-sm" />}
              {!uploadPreview && fileTransfer.status !== "sending" && <FiPaperclip size={20} />}
            </span>
            <span className="min-w-0 flex-1 truncate">{fileTransfer.file.name}{fileTransfer.items?.length > 1 ? ` · ${fileTransfer.items.length} items` : ""}</span>
            {fileTransfer.status !== "sending" && <button type="button" aria-label="Remove selected files" onClick={() => setFileTransfer(null)} className="grid h-9 w-9 shrink-0 place-items-center rounded-full hover:bg-fog-100 dark:hover:bg-white/10"><FiX size={18} /></button>}
          </div>
          {fileTransfer.items?.length > 1 && <div className="scrollbar-hidden flex gap-2 overflow-x-auto py-1">{fileTransfer.items.map((item, index) => { const preview = uploadPreviewItems.find((entry) => entry.index === index); return <div key={item.id} className="relative h-16 w-16 shrink-0 overflow-hidden rounded-lg bg-fog-100 dark:bg-white/10">{preview ? <img src={preview.url} alt={item.file.name} className="h-full w-full object-cover" /> : <span className="grid h-full w-full place-items-center"><FiFileText size={20} /></span>}{fileTransfer.status !== "sending" && <button type="button" aria-label={`Remove ${item.file.name}`} onClick={() => setFileTransfer((previous) => { if (!previous) return null; const items = previous.items.filter((_, itemIndex) => itemIndex !== index); return items.length ? { ...previous, items, file: items[0].file, id: items[0].id, nextIndex: 0 } : null; })} className="absolute right-1 top-1 grid h-5 w-5 place-items-center rounded-full bg-black/70 text-white"><FiX size={13} /></button>}</div>; })}</div>}
          {fileTransfer.status !== "sending" && <div className="flex min-w-0 items-end gap-2">
            {!fileTransfer.voice && <textarea rows={1} maxLength={MAX_LENGTH} value={fileTransfer.caption} disabled={fileTransfer.status !== "ready"} onChange={(event) => setFileTransfer((previous) => previous ? { ...previous, caption: event.target.value } : previous)} placeholder="Add a caption (optional)" aria-label="File caption" className="min-h-11 min-w-0 flex-1 resize-y rounded-xl border border-fog-200 bg-fog-50 px-3 py-2.5 text-base text-ink-900 outline-none focus:border-iris-500 disabled:opacity-70 dark:border-white/10 dark:bg-coal dark:text-white" />}
            <button type="button" disabled={preparingFiles} onClick={() => uploadFile(fileTransfer)} className="min-h-11 shrink-0 rounded-xl bg-iris-600 px-4 font-semibold text-ink-950 hover:bg-iris-500 disabled:cursor-wait disabled:opacity-60">{fileTransfer.status === "failed" ? "Retry" : "Send"}</button>
          </div>}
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

        <div ref={composerRef} className="relative flex min-w-0 items-end gap-1.5">
          {showEmoji && !recording && (
            <div style={{ height: pickerHeight, left: "calc(var(--page-gutter) * -1)", width: "calc(100% + var(--page-gutter) + var(--page-gutter))" }} className="picker-panel absolute bottom-full z-20 mb-0 overflow-hidden rounded-t-[28px] border border-b-0 border-fog-200 bg-fog-50 shadow-xl dark:border-white/10 dark:bg-[#111619]">
              <div className="flex h-full flex-col px-2 pt-2">
                <span className="mx-auto mb-3 h-1.5 w-16 shrink-0 rounded-full bg-ink-300 dark:bg-neutral-500" />
                <div className="mx-auto mb-3 flex w-full max-w-[640px] shrink-0 overflow-hidden rounded-full border border-fog-300 bg-white dark:border-white/15 dark:bg-[#151a1d]">
                  {["emoji", "gif", "stickers"].map((mode) => <button key={mode} type="button" onMouseDown={keepFocus} onClick={() => setPickerMode(mode)} aria-pressed={pickerMode === mode} className={`flex min-h-11 min-w-0 flex-1 items-center justify-center gap-2 px-3 text-sm font-semibold transition ${pickerMode === mode ? "bg-iris-500/15 text-iris-700 dark:bg-white/10 dark:text-iris-300" : "text-ink-500 dark:text-neutral-400"}`}>{mode === "emoji" ? <FiSmile size={19} /> : mode === "gif" ? <span className="text-sm font-black tracking-wider">GIF</span> : <FiImage size={19} />}{mode === "stickers" && <span className="hidden sm:inline">Stickers</span>}</button>)}
                </div>
                {pickerMode === "emoji" && <div className="min-h-0 flex-1 overflow-hidden rounded-t-2xl">
                  <Suspense fallback={<div style={{ height: pickerHeight - 60 }} className="bg-white dark:bg-coal-raised" />}>
                    <EmojiPicker onEmojiClick={({ emoji }) => insertEmoji(emoji)} theme={pickerTheme} emojiStyle="native" width="100%" height={pickerHeight - 60} lazyLoadEmojis skinTonesDisabled previewConfig={{ showPreview: false }} />
                  </Suspense>
                </div>}
                {pickerMode === "gif" && <div className="flex flex-1 flex-col items-center justify-center gap-4 text-center">
                  <span className="grid h-16 w-16 place-items-center rounded-2xl bg-iris-500/10 text-iris-600 dark:text-iris-300"><FiImage size={28} /></span>
                  <button type="button" onMouseDown={keepFocus} onClick={() => chooseFile(gifRef)} className="rounded-full bg-iris-500 px-5 py-2.5 font-semibold text-[#101820]">Choose GIFs</button>
                </div>}
                {pickerMode === "stickers" && <div className="scrollbar-hidden grid flex-1 grid-cols-4 content-start gap-2 overflow-y-auto px-2 py-3 sm:grid-cols-6">
                  {["😀", "🥳", "😂", "🥹", "😍", "😎", "🤔", "😭", "🙏", "👍", "❤️", "🔥", "💯", "🎉", "👀", "✨", "🫶", "😵‍💫", "☠️", "🤍", "💙", "🫡", "🙈", "😺"].map((emoji, index) => <button key={`${emoji}-${index}`} type="button" onMouseDown={keepFocus} onClick={() => sendSticker(emoji)} aria-label={`Send ${emoji} sticker`} className="grid aspect-square place-items-center rounded-2xl text-4xl transition hover:bg-fog-100 active:scale-90 dark:hover:bg-white/10">{emoji}</button>)}
                </div>}
              </div>
            </div>
          )}
          {showAttachments && !recording && (
            <div style={{ height: pickerHeight, left: "calc(var(--page-gutter) * -1)", width: "calc(100% + var(--page-gutter) + var(--page-gutter))" }} className="picker-panel absolute bottom-full z-20 mb-0 flex flex-col overflow-hidden rounded-t-[28px] border border-b-0 border-fog-200 bg-fog-50 px-4 pb-5 pt-2 shadow-xl dark:border-white/10 dark:bg-[#111619]">
              <span className="mx-auto mb-3 h-1.5 w-16 shrink-0 rounded-full bg-ink-300 dark:bg-neutral-500" />
              <div className="mx-auto grid w-full max-w-[640px] grid-cols-4 gap-2 sm:gap-4">
                <button type="button" onMouseDown={keepFocus} onClick={() => chooseFile(galleryRef)} className="flex min-w-0 flex-col items-center gap-2 rounded-2xl px-1 py-2 text-xs font-medium text-ink-700 transition hover:bg-fog-100 dark:text-neutral-200 dark:hover:bg-white/10"><span className="grid h-14 w-full max-w-24 place-items-center rounded-full border border-fog-300 text-sky-500 dark:border-white/15"><FiImage size={25} /></span><span>Gallery</span></button>
                <button type="button" onMouseDown={keepFocus} onClick={() => chooseFile(cameraRef, true)} className="flex min-w-0 flex-col items-center gap-2 rounded-2xl px-1 py-2 text-xs font-medium text-ink-700 transition hover:bg-fog-100 dark:text-neutral-200 dark:hover:bg-white/10"><span className="grid h-14 w-full max-w-24 place-items-center rounded-full border border-fog-300 text-pink-500 dark:border-white/15"><FiCamera size={25} /></span><span>Camera</span></button>
                <button type="button" onMouseDown={keepFocus} onClick={() => chooseFile(gifRef)} className="flex min-w-0 flex-col items-center gap-2 rounded-2xl px-1 py-2 text-xs font-medium text-ink-700 transition hover:bg-fog-100 dark:text-neutral-200 dark:hover:bg-white/10"><span className="grid h-14 w-full max-w-24 place-items-center rounded-full border border-fog-300 text-fuchsia-500 dark:border-white/15"><span className="font-black">GIF</span></span><span>GIF</span></button>
                <button type="button" onMouseDown={keepFocus} onClick={() => chooseFile(documentRef)} className="flex min-w-0 flex-col items-center gap-2 rounded-2xl px-1 py-2 text-xs font-medium text-ink-700 transition hover:bg-fog-100 dark:text-neutral-200 dark:hover:bg-white/10"><span className="grid h-14 w-full max-w-24 place-items-center rounded-full border border-fog-300 text-violet-500 dark:border-white/15"><FiFileText size={25} /></span><span>Document</span></button>
              </div>
              <div className="mt-3 flex min-h-0 flex-1 items-center justify-center border-t border-fog-200 dark:border-white/10">
                <button type="button" onMouseDown={keepFocus} onClick={() => chooseFile(galleryRef)} className="flex items-center gap-2 rounded-full px-4 py-2 text-sm text-ink-500 transition hover:bg-fog-100 dark:text-neutral-400 dark:hover:bg-white/5"><FiImage size={18} />Browse photos</button>
              </div>
            </div>
          )}
          <div
            className={`relative flex min-w-0 flex-1 items-end rounded-[26px] border bg-white p-1 shadow-sm transition-colors dark:bg-coal-input ${
              editing
                ? "border-iris-500"
                : recording
                  ? "border-red-400/60"
                  : "border-fog-200 focus-within:border-iris-400 dark:border-white/10 dark:focus-within:border-white/25"
            }`}
          >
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
                <button type="button" onMouseDown={keepFocus} onClick={toggleEmoji} aria-label={showEmoji ? "Show keyboard" : "Insert emoji"} aria-expanded={showEmoji} title={showEmoji ? "Show keyboard" : "Insert emoji"} className={`grid h-10 w-10 shrink-0 place-items-center rounded-full text-ink-600 transition active:scale-90 hover:bg-fog-100 dark:text-neutral-300 dark:hover:bg-white/10 ${showEmoji ? "bg-fog-100 dark:bg-white/10" : ""}`}>
                  {showEmoji ? <BsKeyboard size={21} /> : <FiSmile size={21} />}
                </button>
                <textarea
                  ref={(node) => { textareaRef.current = node; if (inputRef) inputRef.current = node; }}
                  rows={1}
                  maxLength={MAX_LENGTH}
                  value={message}
                  enterKeyHint={mobileMultiline ? "enter" : "send"}
                  autoComplete="off"
                  onChange={(e) => { setMessage(e.target.value); updateMention(e.target.value, e.target.selectionStart); signalTyping(); }}
                  onSelect={(e) => updateMention(e.currentTarget.value, e.currentTarget.selectionStart)}
                  onPaste={paste}
                  onFocus={() => { setShowEmoji(false); setShowAttachments(false); signalTyping(); }}
                  onBlur={stopTyping}
                  onKeyDown={(e) => {
                    if (e.key === "Escape" && mention) { e.preventDefault(); setMention(null); return; }
                    if (e.key === "Escape" && editing) resetEditing();
                    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && !mobileMultiline) {
                      e.preventDefault();
                      send();
                    }
                  }}
                  placeholder={editing ? "Edit your message…" : "Message"}
                  aria-label="Message"
                  className="scrollbar-hidden block max-h-[140px] min-h-[40px] min-w-0 flex-1 resize-none select-text overflow-y-auto bg-transparent px-1.5 py-2.5 text-[1rem] leading-5 text-ink-900 outline-none placeholder:text-ink-500 dark:text-neutral-100 dark:placeholder:text-neutral-400"
                />
                <input ref={galleryRef} type="file" accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm" multiple onChange={sendFile} className="hidden" />
                <input ref={gifRef} type="file" accept="image/gif" multiple onChange={sendFile} className="hidden" />
                <input ref={documentRef} type="file" accept="application/pdf,text/plain,image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm" multiple onChange={sendFile} className="hidden" />
                <input ref={cameraRef} type="file" accept="image/*" capture="environment" onChange={sendCameraFile} className="hidden" />
                <button type="button" disabled={Boolean(fileTransfer || editing)} onMouseDown={keepFocus} onClick={toggleAttachments} aria-label="Open attachments" aria-expanded={showAttachments} title="Attach photo or file" className={`grid h-10 w-9 shrink-0 place-items-center rounded-full text-ink-600 transition active:scale-90 hover:bg-fog-100 disabled:opacity-40 dark:text-neutral-300 dark:hover:bg-white/10 ${showAttachments ? "bg-fog-100 dark:bg-white/10" : ""}`}><FiPaperclip size={20} /></button>
                <button type="button" disabled={Boolean(fileTransfer || editing)} onMouseDown={keepFocus} onClick={() => chooseFile(cameraRef, true)} aria-label="Take a photo" title="Take a photo" className="grid h-10 w-9 shrink-0 place-items-center rounded-full text-ink-600 transition active:scale-90 hover:bg-fog-100 disabled:opacity-40 dark:text-neutral-300 dark:hover:bg-white/10"><FiCamera size={21} /></button>
              </>
            )}
          </div>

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
