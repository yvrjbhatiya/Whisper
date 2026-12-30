import { useEffect, useRef, useState } from "react";
import { Capacitor, registerPlugin } from "@capacitor/core";
import { authenticatedFetch } from "./api";
import { loadCachedAttachment } from "./attachmentCache";
import { API_URL } from "./config";
import { notify } from "./notify";

const nativeClipboard = registerPlugin("MessageClipboard");
const android = Capacitor.getPlatform() === "android";

export async function writeText(text) {
  if (android && Capacitor.isPluginAvailable("MessageClipboard")) return nativeClipboard.copyText({ text });
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text);
  const field = document.createElement("textarea");
  field.value = text;
  field.style.cssText = "position:fixed;opacity:0;top:0;left:0";
  document.body.appendChild(field);
  try {
    field.select();
    if (!document.execCommand("copy")) throw new Error("Clipboard unavailable");
  } finally {
    field.remove();
  }
}

async function readFile(message, accountId, token, signal) {
  const media = message.attachment?.id ? message.attachment : message.voice;
  let blob = await loadCachedAttachment(accountId, media.id);
  if (!blob) {
    const kind = message.attachment?.id ? "attachment" : "voice";
    const response = await authenticatedFetch(`${API_URL}/api/messages/${kind}/${media.id}`, { token, signal });
    if (!response.ok) throw new Error("File unavailable");
    blob = await response.blob();
  }
  const type = (media.mimeType || blob.type).split(";")[0];
  const voiceExtension = type.endsWith("/mp4") ? "m4a" : type.endsWith("/ogg") ? "ogg" : "webm";
  return new File([blob], media.name || `Voice message.${voiceExtension}`, { type });
}

async function pngForClipboard(file) {
  if (file.type === "image/png") return file;
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    canvas.getContext("2d").drawImage(bitmap, 0, 0);
    return await new Promise((resolve, reject) =>
      canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("Image unavailable")), "image/png"));
  } finally {
    bitmap.close();
  }
}

async function writeFile(filePromise, mimeType, signal) {
  if (android) {
    const file = await filePromise;
    const data = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result.split(",")[1]);
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
    if (signal.aborted) return false;
    await nativeClipboard.copyFile({ name: file.name, mimeType: file.type, data });
    return true;
  }
  if (!mimeType?.startsWith("image/") || !navigator.clipboard?.write || !window.ClipboardItem) return false;
  const png = filePromise.then(pngForClipboard);
  png.catch(() => {});
  await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
  return true;
}

export function useMessageClipboard(accountId, token, protectedRoom = "") {
  const [copiedFile, setCopiedFile] = useState(null);
  const [status, setStatus] = useState("");
  const pendingCopy = useRef(null);
  useEffect(() => {
    setCopiedFile(null);
    return () => pendingCopy.current?.abort();
  }, [accountId, protectedRoom]);
  useEffect(() => {
    if (!copiedFile) return;
    const timer = setTimeout(() => setCopiedFile(null), 10 * 60 * 1000);
    return () => clearTimeout(timer);
  }, [copiedFile]);
  useEffect(() => {
    if (!status) return;
    const timer = setTimeout(() => setStatus(""), 1800);
    return () => clearTimeout(timer);
  }, [status]);

  const copy = async (message, textOnly = false) => {
    if (message.deleted) return;
    pendingCopy.current?.abort();
    const controller = new AbortController();
    pendingCopy.current = controller;
    const { signal } = controller;
    const media = message.attachment?.id ? message.attachment : message.voice;
    try {
      if (!media?.id || textOnly) {
        await writeText(message.text);
        if (signal.aborted) return;
        setCopiedFile(null);
        if (!android) setStatus("Copied");
        return;
      }
      const pending = readFile(message, accountId, token, signal);
      const systemCopy = writeFile(pending, media.mimeType, signal).catch(() => false);
      const file = await pending;
      const shared = await systemCopy;
      if (signal.aborted) return;
      setCopiedFile({ accountId, protectedRoom, file, caption: message.text || "", voice: message.voice?.id ? message.voice : null });
      if (!shared) setStatus("Copied in Whisper");
    } catch {
      if (!signal.aborted) notify.error("Couldn't copy. Please try again.");
    } finally {
      if (pendingCopy.current === controller) pendingCopy.current = null;
    }
  };
  const clearCopy = () => {
    pendingCopy.current?.abort();
    setCopiedFile(null);
  };
  const available = copiedFile?.accountId === accountId && copiedFile?.protectedRoom === protectedRoom;
  return { copy, copiedFile: available ? copiedFile : null, clearCopy, status };
}
