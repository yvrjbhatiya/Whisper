import { mediaType } from "./mlsMediaType.js";

function mediaWorker() {
  return new Worker(new URL("./mlsMediaWorker.js", import.meta.url), {type:"module"});
}

function transform(worker,blob,descriptor,signal) {
  let abort;
  return new Promise((resolve,reject) => {
    signal?.throwIfAborted();
    abort = () => reject(new Error("Media operation stopped."));
    signal?.addEventListener("abort",abort,{once:true});
    worker.onerror = worker.onmessageerror = abort;
    worker.onmessage = ({data}) => data.failed ? abort() : resolve(data);
    worker.postMessage({blob,descriptor});
  }).finally(() => {
    signal?.removeEventListener("abort",abort);
    worker.onerror = worker.onmessageerror = worker.onmessage = null;
  });
}

export function sessionCodec(signal) {
  let worker, idle, tail = Promise.resolve();
  function close() {
    clearTimeout(idle);
    worker?.terminate();
    worker = null;
  }
  signal.addEventListener("abort",close,{once:true});
  return (blob,descriptor) => {
    const job = tail.then(async () => {
      signal.throwIfAborted();
      clearTimeout(idle);
      worker ||= mediaWorker();
      try {
        const result = await transform(worker,blob,descriptor,signal);
        signal.throwIfAborted();
        idle = setTimeout(close,15000);
        return result;
      } catch (error) { close(); throw error; }
    });
    tail = job.then(() => {},() => {});
    return job;
  };
}

const maxBytes = 3 * 1024 * 1024;

async function previewData(file, kind, signal) {
  const image = kind === "m.image" || kind === "m.sticker";
  const element = document.createElement(image ? "img" : kind === "m.audio" ? "audio" : "video");
  const url = URL.createObjectURL(file);
  let fail, timeout;
  try {
    await new Promise((resolve, reject) => {
      fail = () => reject(new Error("Could not read media."));
      const ready = () => resolve();
      element.onerror = fail;
      signal.throwIfAborted();
      signal.addEventListener("abort", fail, { once: true });
      timeout = setTimeout(fail,15000);
      if (image) element.onload = ready;
      else {
        element.muted = true;
        element.preload = "auto";
        element.onloadeddata = ready;
      }
      element.src = url;
    });
    const duration = Number.isFinite(element.duration) ? Math.round(element.duration * 1000) : undefined;
    if (kind === "m.audio") return { duration };
    const w = element.naturalWidth || element.videoWidth;
    const h = element.naturalHeight || element.videoHeight;
    if (!w || !h || w * h > 32000000) throw new Error("Invalid media dimensions.");
    const scale = Math.min(1, 256 / Math.max(w, h));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    canvas.getContext("2d").drawImage(element, 0, 0, canvas.width, canvas.height);
    const thumbnail = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", 0.8));
    if (!thumbnail) throw new Error("Could not create thumbnail.");
    return { w, h, duration, thumbnail, thumbnail_info: {
      w: canvas.width, h: canvas.height, size: thumbnail.size, mimetype: thumbnail.type,
    } };
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener("abort",fail);
    element.onload = element.onerror = element.onloadeddata = null;
    element.removeAttribute("src");
    element.load?.();
    URL.revokeObjectURL(url);
  }
}

export async function prepareMedia(source, mode, signal, processFile) {
  if (!source.size || source.size > maxBytes) throw new Error("Select a file up to 3 MiB.");
  const mime = source.type.split(";")[0].toLowerCase();
  const kind = mediaType(mime, mode);
  // The codec runs in its worker while the browser decodes preview metadata.
  const [main,{thumbnail,...metadata}] = await Promise.all([
    processFile(source, undefined, signal),
    kind === "m.file" ? {} : previewData(source,kind,signal),
  ]);
  const info = { ...metadata, mimetype: mime || "application/octet-stream", size: source.size };
  const small = thumbnail && await processFile(thumbnail, undefined, signal);
  if (small) info.thumbnail_file = JSON.parse(small.descriptor);
  return {
    upload: { file:main.ciphertext, thumbnail:small?.ciphertext },
    file: JSON.parse(main.descriptor),
    media: { kind, name: source.name, info, voice: kind === "m.audio" && mode === "voice" },
  };
}
