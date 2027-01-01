import { useEffect, useState } from "react";
import { FiFileText, FiFilm, FiHeadphones, FiImage, FiMic } from "react-icons/fi";
import { cachedAttachment, loadCachedAttachment } from "../lib/attachmentCache";
import { formatMediaDuration } from "../lib/messageLayout";
import { messageLabel } from "../lib/messageLabel";

export default function ReplyPreview({ reply, original, accountId, mine, onJump }) {
  const [thumbnail, setThumbnail] = useState("");
  const [previewSource, setPreviewSource] = useState(null);
  const deleted = reply.text === "Message deleted" || original?.deleted;
  const attachment = deleted ? null : original?.attachment;
  const image = attachment?.mimeType?.startsWith("image/");
  const video = attachment?.mimeType?.startsWith("video/");
  const previewId = image || video ? attachment.id : null;
  const previewBlob = previewId && previewSource?.previewId === previewId && previewSource.accountId === accountId ? previewSource.blob : null;
  useEffect(() => {
    if (!previewId) return undefined;
    let active = true;
    const key = `${previewId}:preview`;
    const store = (blob) => {
      if (active) setPreviewSource((previous) => previous?.blob === blob && previous.previewId === previewId && previous.accountId === accountId ? previous : { blob, previewId, accountId });
    };
    const update = () => store(cachedAttachment(accountId, key) || (image ? cachedAttachment(accountId, previewId) : null));
    window.addEventListener("whisper-attachment-cache", update);
    update();
    loadCachedAttachment(accountId, key).then((blob) => blob || (image ? loadCachedAttachment(accountId, previewId) : null))
      .then((blob) => { if (blob) store(blob); }).catch(() => {});
    return () => { active = false; window.removeEventListener("whisper-attachment-cache", update); };
  }, [accountId, image, previewId]);
  useEffect(() => {
    if (!previewBlob?.type.startsWith("image/")) { setThumbnail(""); return undefined; }
    const url = URL.createObjectURL(previewBlob);
    setThumbnail({ url, previewId, accountId });
    return () => URL.revokeObjectURL(url);
  }, [accountId, previewId, previewBlob]);
  const voice = !deleted && (original?.voice?.id || (!original && reply.text === "Voice message"));
  const audio = attachment?.mimeType?.startsWith("audio/");
  const gif = attachment?.mimeType === "image/gif";
  const Icon = image ? FiImage : video ? FiFilm : audio ? FiHeadphones : attachment?.id ? FiFileText : voice ? FiMic : null;
  const duration = original?.voice?.duration;
  const excerpt = image || video ? original.text || (gif ? "GIF" : image ? "Photo" : "Video")
    : attachment?.id ? attachment.name || "File"
      : voice ? `Voice message${duration > 0 ? ` · ${formatMediaDuration(duration)}` : ""}` : reply.text || "Message";
  const text = deleted ? "Message deleted" : messageLabel(original) || messageLabel(reply) || excerpt;
  const showThumbnail = previewId && thumbnail?.previewId === previewId && thumbnail.accountId === accountId;
  return <div role="button" tabIndex={0} data-reply-swipe="true" onClick={(event) => { event.stopPropagation(); onJump?.(reply.id); }} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); event.stopPropagation(); onJump?.(reply.id); } }} aria-label={`Jump to quoted message: ${text}`} className="message-reply cursor-pointer transition hover:brightness-95">
    <div className="min-w-0 flex-1 px-2 py-1.5 text-[0.8125rem] leading-snug">
      {!deleted && reply.user && <span className={`block truncate font-semibold ${mine ? "text-white" : "text-ink-700 dark:text-iris-300"}`}>{reply.user}</span>}
      <span className="mt-0.5 flex min-w-0 items-start gap-1 opacity-80">{Icon && <Icon className="mt-0.5 shrink-0" size={13} />}<span className="line-clamp-2 min-w-0 [overflow-wrap:anywhere]">{text}</span></span>
    </div>
    {showThumbnail && <img src={thumbnail.url} alt="" className="w-[50px] shrink-0 self-stretch object-cover" style={{ minHeight: 48, maxHeight: 56 }} />}
  </div>;
}
