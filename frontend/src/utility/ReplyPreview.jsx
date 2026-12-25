import { useEffect, useState } from "react";
import { FiFileText, FiImage, FiMic } from "react-icons/fi";
import { cachedAttachment, loadCachedAttachment } from "../lib/attachmentCache";

export default function ReplyPreview({ reply, original, accountId, mine, compact = false, onJump }) {
  const [thumbnail, setThumbnail] = useState("");
  const [cachedImage, setCachedImage] = useState(null);
  const deleted = reply.text === "Message deleted" || original?.deleted;
  const imageId = !deleted && original?.attachment?.mimeType?.startsWith("image/") ? original.attachment.id : null;
  useEffect(() => {
    if (!imageId) { setCachedImage(null); return undefined; }
    let active = true;
    const update = () => setCachedImage(cachedAttachment(accountId, imageId));
    window.addEventListener("whisper-attachment-cache", update);
    loadCachedAttachment(accountId, imageId).then((blob) => { if (active) setCachedImage(blob); }).catch(() => {});
    return () => { active = false; window.removeEventListener("whisper-attachment-cache", update); };
  }, [accountId, imageId]);
  useEffect(() => {
    if (!imageId || !cachedImage) { setThumbnail(""); return undefined; }
    const url = URL.createObjectURL(cachedImage);
    setThumbnail(url);
    return () => URL.revokeObjectURL(url);
  }, [imageId, cachedImage]);
  const image = Boolean(imageId);
  const file = !deleted && original?.attachment?.id && !image;
  const voice = !deleted && original?.voice?.id;
  const Icon = image ? FiImage : file ? FiFileText : voice ? FiMic : null;
  const text = deleted ? "Message deleted" : image ? original.text || "Photo" : file ? original.text || original.attachment.name || "File" : voice ? "Voice message" : reply.text || "Message";
  return <div role="button" tabIndex={0} data-reply-swipe="true" onClick={(event) => { event.stopPropagation(); onJump?.(reply.id); }} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); event.stopPropagation(); onJump?.(reply.id); } }} aria-label={`Jump to quoted message: ${text}`} className={`mb-1 flex w-full min-w-0 max-w-full cursor-pointer overflow-hidden rounded-[10px] border-l-[3px] transition hover:brightness-95 ${mine ? "border-iris-300 bg-black/15" : "border-iris-500 bg-fog-100 dark:bg-black/25"}`}>
    <div className={`min-w-0 flex-1 ${compact ? "px-px" : "px-1"} py-1 text-xs`}>
      {!deleted && reply.user && <span className={`block truncate font-bold ${mine ? "text-white" : "text-iris-600 dark:text-iris-300"}`}>{reply.user}</span>}
      <span className="mt-0.5 flex min-w-0 items-start gap-1 opacity-80">{Icon && <Icon className="mt-0.5 shrink-0" size={13} />}<span className={`min-w-0 ${compact ? "whitespace-normal break-words" : "truncate"}`} style={compact ? { display: "-webkit-box", WebkitBoxOrient: "vertical", WebkitLineClamp: 2, overflow: "hidden" } : undefined}>{text}</span></span>
    </div>
    {image && thumbnail && <img src={thumbnail} alt="" className="h-12 w-12 shrink-0 object-cover" />}
  </div>;
}
