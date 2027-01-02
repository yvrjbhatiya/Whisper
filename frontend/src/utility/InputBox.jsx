import { AnimatePresence } from "framer-motion";
import MotionPanel from "./MotionPanel";
import { motionAllowed, motionTiming } from "../lib/motion";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { FiLock, FiSend, FiCheck, FiEdit2, FiX, FiTrash2, FiCornerUpLeft, FiPaperclip, FiClipboard, FiLink, FiCamera, FiFileText, FiCrop, FiType, FiPlus } from "react-icons/fi";
import { MdMic } from "react-icons/md";
import { RiEmojiStickerLine } from "react-icons/ri";
import { BsKeyboard } from "react-icons/bs";
import socket from "../socket";
import { notify } from "../lib/notify";
import { Capacitor, registerPlugin } from "@capacitor/core";
import useComposerSurface from "../lib/useComposerSurface";
import { editSelection } from "../lib/composerLayout";
import ComposerPanel from "./ComposerPanel";
import { useConfirm } from "../lib/confirmation";
import Avatar from "./Avatar";
import { apiFetch } from "../lib/api";
import { newOperationId } from "../lib/outbox";
import { pickerFile } from "../lib/pickerMedia";
import { captionable, mediaCaption, messageLabel } from "../lib/messageLabel";
import { isGiphyMedia } from "../lib/giphy";
import { readPickerHistory, recordPickerHistory, sentEmojiIds } from "../lib/pickerHistory";

const MicrophonePermission = registerPlugin("MicrophonePermission");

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

function InputBox({ account, typingRoom, sendDisabled = false, privateTextOnly = false, privateEmoji = false, privateMedia = false, picker, privateDraft = "", onPrivateDraft, onPrivateDocument, active = true, currentRoom, clipboard, token, onLeave, editing, onCancelEdit, onSubmitEdit, replying, onCancelReply, onSendMessage, onSendMedia, onSendSticker, mentionMembers = [], inputRef }) {
  const [recent, setRecent] = useState(null);
  const history = useMemo(() => recent && recent.account === account ? recent.items : readPickerHistory(account), [account, recent]);
  const remember = (group, ids) => {
    const items = recordPickerHistory(account, group, ids);
    if (items) setRecent({ account, items });
  };
  const confirm = useConfirm();
  const mobileMultiline = Capacitor.isNativePlatform() || (typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches);
  const [message, setMessage] = useState(privateDraft);
  const captionEdit = privateMedia && captionable(editing);
  const editValue = captionEdit ? mediaCaption(editing) : editing?.text;
  const removingCaption = captionEdit && Boolean(editValue);
  const beforeEdit = useRef(null);
  const [recording, setRecording] = useState(false);
  const [locked, setLocked] = useState(false);
  const lockRef = useRef(false);
  const stoppedRecording = useRef(null);
  const [seconds, setSeconds] = useState(0);
  const [slide, setSlide] = useState(0);
  const [fileTransfer, setFileTransfer] = useState(() => picker?.previous() || null);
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
    const next = message.slice(0, mention.start) + insert + message.slice(mention.end);
    setMessage(next);
    if (!editing) onPrivateDraft?.(next);
    const cursor = mention.start + insert.length;
    setMention(null);
    pendingCursor.current = cursor;
    textareaRef.current?.focus({ preventScroll: true });
  };
  const mentionMatches = mention ? mentionMembers.filter((member) => `${member.username} ${member.displayName || ""}`.toLowerCase().includes(mention.query.toLowerCase())).slice(0, 6) : [];

  const previewCandidate = !privateTextOnly && message.match(/https?:\/\/[^\s<>]+/i)?.[0]?.replace(/[.,!?;:)\]}]+$/, "");
  useEffect(() => {
    const requestId = ++previewRequestRef.current;
    if (!previewCandidate || editing || fileTransfer || recording) { setLinkPreview(null); return undefined; }
    let url;
    try { url = new URL(previewCandidate); } catch { setLinkPreview(null); return undefined; }
    url.hash = "";
    if (!["http:", "https:"].includes(url.protocol) || url.href === previewHiddenUrl || /(^|\.)giphy\.com$/i.test(url.hostname)) { setLinkPreview(null); return undefined; }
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
  const growthRef = useRef(null);
  const textareaRef = useRef(null);
  const bindInput = useCallback(node => {
    textareaRef.current = node;
    if (inputRef) inputRef.current = node;
  }, [inputRef]);
  const surface = useComposerSurface(composerRef, textareaRef, mobileMultiline, active && !fileTransfer && !cameraEdit);
  const closeSurface = surface.close;
  useLayoutEffect(() => {
    if (!active && surface.mode !== "none") closeSurface();
  }, [active, closeSurface, surface.mode]);
  const showEmoji = surface.mode === "emoji";
  const showAttachments = surface.mode === "attachments";
  const pendingCursor = useRef(null);
  const audioRef = useRef(null);
  const galleryRef = useRef(null);
  const videoRef = useRef(null);
  const recentPhotos = useRef([]);
  const gifRef = useRef(null);
  const documentRef = useRef(null);
  const cameraRef = useRef(null);
  const choosingFileRef = useRef(false);
  const uploadInProgressRef = useRef(false);
  const sendInProgressRef = useRef(false);
  const cameraSendingRef = useRef(false);
  const typingTimerRef = useRef(null);
  const lastTypingRef = useRef(0);

  const typingDestination = privateTextOnly ? typingRoom : currentRoom;
  const stopTyping = () => {
    clearTimeout(typingTimerRef.current);
    if (lastTypingRef.current && socket.connected && typingDestination) socket.emit("typing", { room: typingDestination, active: false });
    lastTypingRef.current = 0;
  };
  const signalTyping = () => {
    if (!typingDestination || !socket.connected) return;
    const now = Date.now();
    if (!lastTypingRef.current || now - lastTypingRef.current >= 1500) {
      lastTypingRef.current = now;
      socket.emit("typing", { room: typingDestination, active: true });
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
  }, [typingDestination]);

  const recorderRef = useRef(null);
  const streamRef = useRef(null);
  const holdingRef = useRef(false);
  const recordingGenerationRef = useRef(0);
  const micGesture = useRef(null);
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
    const previous = el.style.height;
    const growth = growthRef.current;
    const currentHeight = growth?.playState === "running" ? getComputedStyle(el).height : previous;
    // Measure the text without the old animated height masking a shrinking line.
    growth?.cancel();
    el.style.height = "auto";
    const target = Math.min(el.scrollHeight, MAX_HEIGHT) + "px";
    el.style.height = target;
    growthRef.current = currentHeight && currentHeight !== target && motionAllowed()
      ? el.animate([{ height: currentHeight }, { height: target }], { duration: motionTiming.tab, easing: motionTiming.easeChange })
      : null;
  }, [message, recording]);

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

  useLayoutEffect(() => {
    if (!editing) {
      if (beforeEdit.current !== null) setMessage(beforeEdit.current);
      beforeEdit.current = null;
      return;
    }
    beforeEdit.current ??= message;
    setMessage(editValue);
    const frame = requestAnimationFrame(() => textareaRef.current?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing,editValue]);

  useEffect(() => {
    const generationRef = recordingGenerationRef;
    const interrupt = () => {
      if (document.hidden && (recorderRef.current || holdingRef.current)) {
        generationRef.current++;
        discardRecording();
      }
    };
    document.addEventListener("visibilitychange", interrupt);
    return () => {
      document.removeEventListener("visibilitychange", interrupt);
      generationRef.current++;
      holdingRef.current = false;
      if (recorderRef.current) discardRecording();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentRoom, active, sendDisabled]);

  const releaseMic = () => {
    stoppedRecording.current = null;
    micGesture.current = null;
    lockRef.current = false;
    setLocked(false);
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
    if (stoppedRecording.current) return stoppedRecording.current();
    try {
      if (recorder.state !== "inactive") recorder.stop();
    } catch {
      /* empty */
    }
  };

  const startRecording = async () => {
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
    // Only an intentional release or explicit Send can authorize an upload.
    cancelledRef.current = true;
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
    let reachedLimit = false;
    const complete = async () => {
      if (recorderRef.current !== recorder) return;
      const elapsed = Math.min(MAX_RECORD_SECONDS * 1000, Date.now() - startedAtRef.current);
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
    recorder.onstop = () => {
      if (recorderRef.current !== recorder) return;
      if (reachedLimit && cancelledRef.current) {
        // The user can decide later, without leaving the microphone open.
        stoppedRecording.current = complete;
        stream.getTracks().forEach(track => track.stop());
        streamRef.current = null;
        return;
      }
      void complete();
    };

    startedAtRef.current = Date.now();
    try { recorder.start(250); }
    catch {
      discardRecording();
      return notify.error("Could not start voice recording.");
    }
    setSeconds(0);
    setRecording(true);
    surface.close();
    navigator.vibrate?.(15);

    timerRef.current = setInterval(() => {
      const elapsed = (Date.now() - startedAtRef.current) / 1000;
      setSeconds(Math.min(MAX_RECORD_SECONDS, Math.floor(elapsed)));
      if (elapsed < MAX_RECORD_SECONDS) return;
      clearInterval(timerRef.current);
      if (!lockRef.current) return finishRecording(true);
      // Hands-free recording must never send at the time limit.
      reachedLimit = true;
      try { recorder.stop(); }
      catch { discardRecording(); notify.error("Recording stopped at the time limit."); }
    }, 200);
  };

  const onMicDown = (e) => {
    if (!e.isPrimary || e.button !== 0 || lockRef.current || holdingRef.current || recorderRef.current) return;
    e.preventDefault();
    micGesture.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
    try { e.currentTarget.setPointerCapture(e.pointerId); }
    catch { micGesture.current = null; return; }
    startRecording();
  };

  const onMicMove = (e) => {
    const start = micGesture.current;
    if (!holdingRef.current || start?.id !== e.pointerId || !recorderRef.current) return;
    const dx = e.clientX - start.x;
    const up = start.y - e.clientY;
    if (up >= 72 && dx > -CANCEL_DISTANCE && up > Math.abs(dx) * 1.25) {
      lockRef.current = true;
      holdingRef.current = false;
      setLocked(true);
      setSlide(0);
      navigator.vibrate?.(15);
      return;
    }
    setSlide(Math.max(-CANCEL_DISTANCE, Math.min(0, Math.round(dx))));
  };

  const onMicUp = (e) => {
    if (!holdingRef.current || micGesture.current?.id !== e.pointerId) return;
    holdingRef.current = false;
    if (!recorderRef.current) return;
    const dx = e.clientX - micGesture.current.x;
    finishRecording(dx > -CANCEL_DISTANCE);
  };

  const onMicCancel = (event) => {
    if (!holdingRef.current || micGesture.current?.id !== event.pointerId) return;
    holdingRef.current = false;
    if (recorderRef.current) finishRecording(false);
  };

  const toggleEmoji = () => showEmoji ? surface.showKeyboard() : surface.openPanel("emoji");

  const selectionKind = target => {
    if (target === cameraRef.current) return "camera";
    if (target === audioRef.current) return "audio";
    return target === documentRef.current ? "document" : "media";
  };

  const chooseFile = async (targetRef, isCamera = false, keepPanel = false) => {
    if (!keepPanel) surface.close();
    if (choosingFileRef.current) return;
    choosingFileRef.current = true;
    const room = roomRef.current;
    try {
      let explained = false;
      try { explained = localStorage.getItem("whisperFileAccessExplained") === "1"; } catch { /* empty */ }
      if (Capacitor.getPlatform() === "android" && !explained) {
        const accepted = await confirm({ title: isCamera ? "Open camera" : "Choose photos or files", description: isCamera ? "Whisper uses the camera only to capture a photo you choose to send." : "Choose files to preview before sending. You can use the system picker without enabling recent photos.", confirmLabel: isCamera ? "Open camera" : "Choose file", icon: isCamera ? "camera" : "file" });
        if (!accepted || roomRef.current !== room) return;
        try { localStorage.setItem("whisperFileAccessExplained", "1"); } catch { /* empty */ }
      }
      const source = targetRef.current;
      if (!source) return;
      if (picker) picker.open(source, selectionKind(source), fileTransfer);
      else source.click();
    } finally { choosingFileRef.current = false; }
  };

  const sendCameraFile = async (file) => {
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

  const editAtCursor = (emoji) => {
    const el = textareaRef.current;
    if (!el) return;
    const { value, cursor } = editSelection(el.value, el.selectionStart, el.selectionEnd, emoji);
    if (value.length > MAX_LENGTH) return;
    if (value === message) return el.setSelectionRange(cursor, cursor);
    pendingCursor.current = cursor;
    if (!editing) onPrivateDraft?.(value);
    setMessage(value);
    updateMention(value, cursor);
  };

  useLayoutEffect(() => {
    const cursor = pendingCursor.current;
    if (cursor === null) return;
    textareaRef.current?.setSelectionRange(cursor, cursor);
    pendingCursor.current = null;
  }, [message]);

  const resetEditing = () => {
    setMessage("");
    onCancelEdit?.();
  };

  const sendText = async (text, edit) => {
    if ((!text && !(edit && removingCaption)) || sendInProgressRef.current) return;
    const room = roomRef.current;
    const draft = message;
    sendInProgressRef.current = true;
    try {
      const saved = edit
        ? text === editValue || await onSubmitEdit(edit, text)
        : await onSendMessage(text, replying);
      if (!saved || roomRef.current !== room) return;
      if (edit && text === editValue) return resetEditing();
      if (!edit) remember("emoji", sentEmojiIds(text));
      setMessage((current) => current === draft ? "" : current);
      setMention(null);
      if (edit) onCancelEdit?.();
      else onCancelReply?.();
    } finally { sendInProgressRef.current = false; }
  };

  const send = () => {
    if (sendDisabled) return;
    stopTyping();
    const text = message.trim();
    if (!privateTextOnly && !editing && text === "/leave") {
      setMessage("");
      return onLeave?.();
    }
    return sendText(text, editing);
  };

  const textOnly = privateTextOnly && !privateMedia;
  const sendGiphy = privateTextOnly && privateMedia && import.meta.env.VITE_GIPHY_KEY?.trim() ? async item => {
    if (editing || fileTransfer || sendInProgressRef.current || !isGiphyMedia(item.url)) return;
    sendInProgressRef.current = true;
    try {
      const saved = await onSendMessage(item.url, replying, item.credit, item.ratio);
      if (saved) onCancelReply?.();
      else notify.error("Couldn’t send GIF. Tap to try again.");
      return saved;
    } catch { notify.error("Couldn’t send GIF. Tap to try again."); }
    finally { sendInProgressRef.current = false; }
  } : null;
  const pendingReactions = useRef(new Set());
  const sendReaction = async item => {
    if (textOnly || editing || fileTransfer || pendingReactions.current.has(item)) return;
    const room = roomRef.current;
    pendingReactions.current.add(item);
    try {
      if (item.type === "sticker" && onSendSticker) {
        const saved = await onSendSticker(item.id, replying);
        if (saved && roomRef.current === room) {
          remember("sticker", [item.id]);
          if (replying) onCancelReply?.();
        } else if (!saved) notify.error("Couldn’t send sticker. Tap to try again.");
        return saved;
      }
      const file = await pickerFile(item);
      if (roomRef.current !== room || !composerRef.current) return;
      const kind = privateMedia && item.type === "sticker" ? "sticker" : "attachment";
      const saved = await onSendMedia(room, [{ id: newOperationId(), file,
        command: { kind, mimeType: file.type, name: file.name, text: "" } }]);
      if (saved && roomRef.current === room) remember(item.type, [item.id]);
      else if (!saved) notify.error("Couldn’t send this item. Tap to try again.");
    } catch {
      notify.error("Couldn’t send this item. Tap to try again.");
    } finally { pendingReactions.current.delete(item); }
  };
  const uploadFile = async (transfer) => {
    if (uploadInProgressRef.current) return;
    uploadInProgressRef.current = true;
    const items = transfer.items?.length ? transfer.items : [{ file: transfer.file, id: transfer.id }];
    const mediaGroupId = items.length > 1 ? (transfer.mediaGroupId || newOperationId()) : undefined;
    setFileTransfer({ ...transfer, mediaGroupId, status: "sending" });
    try {
      const saved = await onSendMedia(transfer.room, items.map((item, index) => ({
        id: item.id, file: item.file, wireFile: item.uploadFile,
        ...(privateMedia && {document:item.document}),
        command: transfer.voice
          ? { kind: "voice", encoding: item.encoding, mimeType: item.file.type, duration: transfer.voice.duration }
          : { kind: "attachment", encoding: item.encoding, mimeType: item.file.type, name: item.file.name,
            text: index === 0 ? transfer.caption || "" : "", mediaGroupId },
      })));
      if (saved && transfer.room === roomRef.current && !Capacitor.isPluginAvailable("RecentPhotos")) {
        const photos = items.map(({ file }) => file).filter(file => ["image/jpeg", "image/png", "image/webp"].includes(file.type));
        if (photos.length) {
          let budget = 8 * 1024 * 1024;
          recentPhotos.current = [...new Set([...photos, ...recentPhotos.current])].filter(file => {
            if (file.size > budget) return false;
            budget -= file.size;
            return true;
          }).slice(0, 8);
        }
      }
      setFileTransfer((current) => current?.id !== transfer.id ? current :
        saved ? null : { ...current, status: "failed" });
    } finally { uploadInProgressRef.current = false; }
  };

  const prepareFiles = async (files, caption = "", voice = null, kind = "media") => {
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
      const prepared = await compressSelectedFiles(selected, kind === "document" || kind === "original");
      if (roomRef.current !== room) return;
      const items = prepared.map((item) => ({ ...item, document:kind === "document", id: globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}` }));
      setFileTransfer({ file: items[0].file, items, room, id: items[0].id, caption, voice, status: "ready" });
    } catch (error) {
      notify.error(error?.message || "Couldn't prepare these files. Please try again.", { title: "File not ready" });
    } finally {
      setPreparingFiles(false);
    }
  };

  const prepareFile = (file, caption = "", voice = null) => prepareFiles(file ? [file] : [], caption, voice);

  const selectAudio = async (file) => {
    if (!file) return;
    if (!file.type.startsWith("audio/") || !file.size || file.size >= MAX_UPLOAD_BYTES) {
      return notify.error("Select an audio file under 3 MB.");
    }
    const room = roomRef.current;
    const url = URL.createObjectURL(file);
    const audio = new Audio();
    try {
      const duration = await new Promise((resolve, reject) => {
        audio.onloadedmetadata = () => resolve(audio.duration);
        audio.onerror = reject;
        audio.preload = "metadata";
        audio.src = url;
      });
      if (roomRef.current !== room || !audioRef.current) return;
      if (!Number.isFinite(duration) || duration <= 0 || duration > MAX_RECORD_SECONDS) {
        return notify.error("Select a playable audio clip up to 2 minutes long.");
      }
      await prepareFile(file, "", { duration: Math.max(1, Math.round(duration)) });
    } catch {
      notify.error("This audio clip could not be opened.");
    } finally {
      URL.revokeObjectURL(url);
    }
  };

  const prepareSelection = async (selected, kind) => {
    if (!selected.length) return;
    if (kind === "camera") return sendCameraFile(selected[0]);
    if (kind === "audio") return selectAudio(selected[0]);
    if (fileTransfer && fileTransfer.status !== "sending") {
      const current = fileTransfer.items || [{ file: fileTransfer.file, id: fileTransfer.id }];
      const allowed = ["image/jpeg", "image/png", "image/webp", "image/gif", "video/mp4", "video/webm", "application/pdf", "text/plain"];
      const combined = [...current, ...selected];
      if (combined.length > 10) notify.error("Choose up to 10 items at once.", { title: "Too many files" });
      else if (selected.some((file) => !file.size || !allowed.includes(file.type))) notify.error("Choose supported, non-empty files.", { title: "File not supported" });
      else {
        setPreparingFiles(true);
        try {
          const prepared = await compressSelectedFiles(selected, kind === "document" || kind === "original");
          const items = [...current, ...prepared.map((item) => ({ ...item, document:kind === "document", id: globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}` }))];
          setFileTransfer((previous) => previous?.id === fileTransfer.id && previous.status !== "sending"
            ? { ...previous, items } : previous);
        } catch (error) {
          notify.error(error?.message || "Couldn't prepare these files. Please try again.", { title: "File not ready" });
        } finally {
          setPreparingFiles(false);
        }
      }
    } else prepareFiles(selected, "", null, kind);
  };

  const sendFile = (event) => {
    const target = event.currentTarget;
    const selected = Array.from(target.files || []);
    target.value = "";
    void prepareSelection(selected, selectionKind(target));
  };

  useLayoutEffect(() => {
    const selection = picker?.take();
    if (selection) void prepareSelection(selection.files, selection.kind);
  });

  const paste = (event) => {
    const file = event.clipboardData.files?.[0];
    if (!file) return;
    event.preventDefault();
    if (!textOnly) prepareFile(file);
  };

  const keepFocus = (e) => e.preventDefault();
  const willCancel = slide <= -CANCEL_DISTANCE;
  const slideProgress = Math.min(1, Math.abs(slide) / CANCEL_DISTANCE);
  const selectedMedia = fileTransfer?.items?.[mediaPreviewIndex] || fileTransfer?.items?.[0];
  const selectedPreview = uploadPreviewItems.find((item) => item.index === mediaPreviewIndex) || uploadPreviewItems[0];

  return (
    <div ref={composerRef} className="composer shrink-0 select-none bg-[#f2f2f2] dark:bg-coal">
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
        <AnimatePresence initial={false}>{(editing || replying) && !recording && (
          <MotionPanel origin="bottom center" fromScale={.98} duration={motionTiming.tab / 1000} className="mx-3 flex items-center gap-2.5 rounded-t-2xl border border-b-0 border-iris-600/25 bg-iris-600/10 px-4 py-2 text-ink-800 dark:text-neutral-100">
            {editing ? <>
              <FiEdit2 size={14} className="shrink-0" />
              <span className="flex-1 truncate text-sm font-medium">{captionEdit ? "Editing caption" : "Editing message"}</span>
              <button
                type="button"
                onMouseDown={keepFocus}
                onClick={resetEditing}
                aria-label="Cancel editing"
                className="grid h-7 w-7 place-items-center rounded-full transition hover:bg-black/5 dark:hover:bg-white/10"
              >
                <FiX size={16} />
              </button>
            </> : <>
              <FiCornerUpLeft size={14} className="shrink-0" />
              <span className="flex-1 truncate text-sm font-medium">Replying to: {messageLabel(replying) || replying.text || (replying.attachment?.id ? (replying.attachment.mimeType?.startsWith("image/") ? "Photo" : replying.attachment.name || "File") : replying.voice?.id ? "Voice message" : "Message")}</span>
              <button type="button" onMouseDown={keepFocus} onClick={onCancelReply} aria-label="Cancel reply" className="grid h-7 w-7 place-items-center rounded-full transition hover:bg-black/5 dark:hover:bg-white/10"><FiX size={16} /></button>
            </>}
          </MotionPanel>
        )}</AnimatePresence>
        <div className="composer-row relative flex min-w-0 items-end gap-1.5">
          <div
            className={`composer-pill relative flex min-w-0 flex-1 items-end rounded-[26px] border bg-white p-1 transition-colors dark:bg-coal-input ${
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
                {locked ? <div className="motion-tab flex flex-1 items-center justify-end gap-3">
                  <button type="button" className="grid h-10 w-10 place-items-center text-red-500"
                    aria-label="Discard voice recording" onClick={discardRecording}><FiTrash2 size={19}/></button>
                  <button type="button" className="grid h-10 w-10 place-items-center text-iris-600 dark:text-iris-300"
                    aria-label="Send voice recording" onClick={() => finishRecording(true)}><FiSend size={20}/></button>
                </div> : <span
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
                </span>}
              </div>
            ) : (
              <>
                <button type="button" disabled={privateTextOnly && !privateEmoji} onMouseDown={keepFocus} onClick={toggleEmoji} data-alternate={showEmoji} aria-label={showEmoji ? "Show keyboard" : "Insert emoji"} aria-expanded={showEmoji} title={showEmoji ? "Show keyboard" : "Insert emoji"} className="composer-icons grid h-10 w-10 shrink-0 place-items-center rounded-full text-ink-600 transition active:scale-90 hover:bg-fog-100 dark:text-neutral-300 dark:hover:bg-white/10">
                  <RiEmojiStickerLine size={24} /><BsKeyboard size={22} />
                </button>
                <textarea
                  ref={bindInput}
                  rows={1}
                  maxLength={MAX_LENGTH}
                  value={message}
                  enterKeyHint={mobileMultiline ? "enter" : "send"}
                  autoComplete="off"
                  onChange={(e) => { setMessage(e.target.value); if (!editing) onPrivateDraft?.(e.target.value); updateMention(e.target.value, e.target.selectionStart); signalTyping(); }}
                  onSelect={(e) => updateMention(e.currentTarget.value, e.currentTarget.selectionStart)}
                  onPaste={paste}
                  spellCheck={privateTextOnly ? false : undefined}
                  onFocus={() => { surface.focusInput(); }}
                  onBlur={() => { surface.blurInput(); stopTyping(); }}
                  onKeyDown={(e) => {
                    if (e.key === "Escape" && mention) { e.preventDefault(); setMention(null); return; }
                    if (e.key === "Escape" && editing) resetEditing();
                    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && !mobileMultiline) {
                      e.preventDefault();
                      send();
                    }
                  }}
                  placeholder={captionEdit ? "Add a caption" : editing ? "Edit your message…" : "Message"}
                  aria-label="Message"
                  className="scrollbar-hidden block max-h-[140px] min-h-[40px] min-w-0 flex-1 resize-none select-text overflow-y-auto bg-transparent px-1.5 py-2.5 text-[1rem] leading-5 text-ink-900 outline-none placeholder:text-ink-500 dark:text-neutral-100 dark:placeholder:text-neutral-400"
                />
                <input ref={audioRef} type="file" accept="audio/*" onChange={sendFile} className="hidden" />
                <input ref={videoRef} type="file" accept="video/mp4,video/webm" multiple onChange={sendFile} className="hidden" />
                <input ref={galleryRef} type="file" accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm" multiple onChange={sendFile} className="hidden" />
                <input ref={gifRef} type="file" accept="image/gif" multiple onChange={sendFile} className="hidden" />
                <input ref={documentRef} type="file" accept="application/pdf,text/plain,image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm" multiple onChange={sendFile} className="hidden" />
                <input ref={cameraRef} type="file" accept="image/*" capture="environment" onChange={sendFile} className="hidden" />
                <button type="button" disabled={Boolean((textOnly && !onPrivateDocument) || fileTransfer || editing)} onMouseDown={keepFocus} onClick={textOnly ? onPrivateDocument : surface.toggleAttachments} aria-label="Open attachments" aria-expanded={showAttachments} title="Attach photo or file" className={`composer-clip grid h-10 w-10 shrink-0 place-items-center rounded-full text-ink-600 transition active:scale-90 hover:bg-fog-100 disabled:opacity-40 dark:text-neutral-300 dark:hover:bg-white/10 ${showAttachments ? "bg-fog-100 dark:bg-white/10" : ""}`}><FiPaperclip size={20} /></button>
                <button type="button" disabled={Boolean(textOnly || fileTransfer || editing)} onMouseDown={keepFocus} onClick={() => chooseFile(cameraRef, true)} aria-label="Take a photo" title="Take a photo" className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-ink-600 transition active:scale-90 hover:bg-fog-100 disabled:opacity-40 dark:text-neutral-300 dark:hover:bg-white/10"><FiCamera size={21} /></button>
              </>
            )}
          </div>

          <button
            type="button"
            data-alternate={Boolean(hasText || editing)}
            disabled={sendDisabled || Boolean((textOnly || editing) && !hasText && !removingCaption)}
            onMouseDown={keepFocus}
            onClick={hasText || editing ? send : undefined}
            onPointerDown={hasText || editing ? undefined : onMicDown}
            onPointerMove={onMicMove}
            onPointerUp={onMicUp}
            onPointerCancel={onMicCancel}
            onLostPointerCapture={onMicCancel}
            onContextMenu={(event) => event.preventDefault()}
            aria-label={locked ? "Voice recording locked" : editing ? "Save edit" : hasText ? "Send message" : "Hold to record a voice message"}
            aria-disabled={locked || undefined}
            title={hasText || editing ? undefined : "Hold to record"}
            style={{ touchAction: "none", WebkitTouchCallout: "none", WebkitUserSelect: "none" }}
            className={`composer-icons relative grid h-12 w-12 shrink-0 place-items-center rounded-full text-ink-950 transition-transform disabled:from-fog-200 disabled:to-fog-200 disabled:text-ink-400 disabled:shadow-none dark:disabled:from-neutral-700 dark:disabled:to-neutral-700 dark:disabled:text-neutral-500 ${
              recording ? "scale-[1.04] bg-red-500" : "bg-gradient-to-br from-iris-500 to-iris-700 active:scale-95"
            }`}
          >
            {recording && seconds < MAX_RECORD_SECONDS && <span className="absolute inset-0 animate-ping rounded-full bg-red-500/30" aria-hidden="true" />}
            {recording && !locked && <span className="motion-tab pointer-events-none absolute bottom-full mb-2 grid justify-items-center rounded-full bg-white px-3 py-2 text-iris-600 shadow dark:bg-coal-raised dark:text-iris-300" aria-hidden="true">↑<FiLock size={16}/></span>}
            {locked ? <FiLock size={20}/> : <MdMic size={24} className="relative" />}
            {editing ? <FiCheck size={21} /> : <FiSend size={21} className="-ml-px mt-px" />}
          </button>
        </div>

        {!recording && !hasText && !editing && (
          <p className="sr-only">Hold the microphone button to record a voice message, release to send.</p>
        )}
        <ComposerPanel surface={surface} textOnly={textOnly || Boolean(editing || fileTransfer)} edit={editAtCursor}
          history={history} stickerPacks={Boolean(onSendSticker)} sendReaction={sendReaction} sendGiphy={sendGiphy}
          photos={recentPhotos.current} room={currentRoom}
          uploadLimit={MAX_UPLOAD_BYTES}
          selectPhoto={(file, original) => { surface.close(); void prepareSelection([file], original ? "original" : "media"); }}
          choose={(name, keepPanel) => !textOnly && chooseFile({
            Gallery: galleryRef, Camera: cameraRef, Video: videoRef, GIF: gifRef, Document: documentRef, Audio: audioRef,
          }[name], name === "Camera", keepPanel)} />
      </div>
    </div>
  );
}

export default InputBox;
