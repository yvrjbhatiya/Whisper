import ZoomableImage from "./ZoomableImage";
import { useEffect, useState } from "react";

export default function PrivatePreview({ preview, onClose }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    const src = URL.createObjectURL(preview.blob);
    setUrl(src);
    const hide = () => { if (document.hidden) onClose(); };
    const back = event => { if (event.key === "Escape") { event.stopPropagation(); onClose(); } };
    window.__whisperCloseMediaPreview = onClose;
    window.addEventListener("keydown", back, true);
    document.addEventListener("visibilitychange", hide);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      if (window.__whisperCloseMediaPreview === onClose) delete window.__whisperCloseMediaPreview;
      window.removeEventListener("keydown", back, true);
      URL.revokeObjectURL(src);
    };
  }, [preview, onClose]);
  return <div role="dialog" aria-label="Verified media" className="motion-media absolute inset-0 z-50 flex flex-col justify-center bg-black/90 text-white">
    <button className="absolute right-4 top-4 z-10 p-3" onClick={onClose}>Close preview</button>
    {url && (preview.blob.type.startsWith("image/") ? <ZoomableImage src={url} alt={preview.name} onDismiss={onClose} /> :
      preview.blob.type.startsWith("video/") ? <video className="max-h-[80vh] max-w-full" src={url} controls /> : <audio className="mx-auto max-w-full" src={url} controls />)}
  </div>;
}
