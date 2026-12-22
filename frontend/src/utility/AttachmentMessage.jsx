import { useEffect, useState } from "react";
import { FiDownload, FiFileText } from "react-icons/fi";
import { API_URL } from "../lib/config";

function AttachmentMessage({ attachment, token, mine }) {
  const [url, setUrl] = useState("");
  const [failed, setFailed] = useState(false);
  const image = attachment.mimeType?.startsWith("image/");

  useEffect(() => {
    let objectUrl = "";
    let cancelled = false;
    fetch(`${API_URL}/api/messages/attachment/${attachment.id}`, { headers: { Authorization: `Bearer ${token}` } })
      .then((response) => {
        if (!response.ok) throw new Error("download failed");
        return response.blob();
      })
      .then((blob) => {
        objectUrl = URL.createObjectURL(blob);
        if (!cancelled) setUrl(objectUrl);
      })
      .catch(() => !cancelled && setFailed(true));
    return () => { cancelled = true; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [attachment.id, token]);

  if (failed) return <span className="text-sm opacity-80">File unavailable</span>;
  if (!url) return <span className="text-sm opacity-80">Loading file…</span>;
  if (image) return <a href={url} download={attachment.name} onClick={(event) => event.stopPropagation()}><img src={url} alt={attachment.name} className="max-h-64 max-w-full rounded-lg object-contain" /></a>;
  return <a href={url} download={attachment.name} onClick={(event) => event.stopPropagation()} className={`flex min-w-[180px] items-center gap-3 rounded-lg p-2 ${mine ? "bg-white/15" : "bg-fog-100 dark:bg-white/10"}`}><FiFileText size={24} /><span className="min-w-0 flex-1 truncate text-sm font-semibold">{attachment.name}</span><FiDownload size={17} /></a>;
}

export default AttachmentMessage;
