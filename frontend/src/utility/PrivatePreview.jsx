import ZoomableImage, { PreviewVideo } from "./ZoomableImage";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { AnimatePresence } from "framer-motion";
import MotionPanel from "./MotionPanel";
import { motionAllowed, motionTiming } from "../lib/motion";
import { createPortal } from "react-dom";
import { FiArrowLeft, FiDownload, FiSmile } from "react-icons/fi";
import { GoShareAndroid } from "react-icons/go";
import { dayLabel, formatTime } from "../lib/config";
import { mediaCaption } from "../lib/messageLabel";
import { creditFor } from "../lib/giphy";
import { Attribution } from "./Giphy";

function usePreviewUrl(preview, onClose) {
  const [url, setUrl] = useState("");
  useLayoutEffect(() => {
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
  return url;
}

export function GifPreview({ preview, message, onClose, onForward, onReply, onReact, onMore }) {
  const dialog = useRef(null);
  const url = usePreviewUrl(preview,onClose);
  useLayoutEffect(() => {
    const node = dialog.current;
    node.showModal();
    return () => node.close();
  },[]);
  useEffect(() => {
    if (!message) onClose();
  },[message,onClose]);
  const finish = action => {
    dialog.current.close();
    onClose();
    action();
  };
  const button = "grid h-11 w-11 shrink-0 place-items-center rounded-full active:bg-white/10";
  return createPortal(<dialog ref={dialog} aria-label="GIF preview"
    onCancel={event => {event.preventDefault();onClose();}}
    className="fixed inset-0 m-0 h-full max-h-none w-full max-w-none bg-black p-0 text-white">
    {message && <div className="motion-media h-app flex flex-col">
      <header className="safe-t flex min-h-[calc(var(--safe-top)+60px)] shrink-0 items-center gap-1 bg-coal-header px-2">
        <button type="button" className={button} aria-label="Close GIF preview" onClick={onClose}><FiArrowLeft size={22}/></button>
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">{preview.sender}</p>
          <p className="truncate text-xs text-white/75">{dayLabel(message.timestamp)} · {formatTime(message.timestamp)}</p>
        </div>
        {preview.save && <button type="button" className={button} aria-label="Save GIF" onClick={preview.save}><FiDownload size={21}/></button>}
        {onForward && <button type="button" className={button} aria-label="Forward GIF" onClick={() => finish(onForward)}><GoShareAndroid size={22}/></button>}
      </header>
      {url && <ZoomableImage immersive gif={preview.blob} src={url} alt="GIF" thumbnail={preview.thumbnail} onDismiss={onClose}/>}
      <footer className="safe-b shrink-0 bg-coal-header">
        {mediaCaption(message) && <p className="max-h-24 overflow-y-auto whitespace-pre-wrap break-words px-4 py-2 text-center">{mediaCaption(message)}</p>}
        {!message.privateFile && <div className="dark mx-auto max-w-xs px-3">
          <Attribution credit={creditFor(message.giphyCredit)}/>
        </div>}
        {(onReply || onReact) && <div className="mx-auto flex max-w-xl items-center gap-1 px-4 pb-3 pt-1">
          {onReply && <button type="button" onClick={() => finish(onReply)}
            className="h-11 min-w-0 flex-1 rounded-full bg-white/10 px-4 text-left text-white/75">Reply</button>}
          {onReact && <>
            {["❤️","👍"].map(emoji => <button type="button" key={emoji} className={button + " text-2xl"}
              aria-label={"React with " + emoji} onClick={() => finish(() => onReact(emoji))}>{emoji}</button>)}
            <button type="button" className={button} aria-label="More reactions" onClick={() => finish(onMore)}><FiSmile size={24}/></button>
          </>}
        </div>}
      </footer>
    </div>}
  </dialog>,document.body);
}

export default function PrivatePreview({ preview, onClose, onSave }) {
  // Animate voluntary dismissal only. Visibility loss and removal close immediately.
  const [open, setOpen] = useState(true);
  const dismiss = useCallback(() => {
    if (motionAllowed() && !preview.blob.type.startsWith("audio/")) setOpen(false);
    else onClose();
  }, [onClose, preview]);
  const url = usePreviewUrl(preview,dismiss);
  return <AnimatePresence onExitComplete={onClose}>{open &&
    <MotionPanel role="dialog" aria-label="Verified media" fromScale={1} duration={motionTiming.media / 1000}
      className="absolute inset-0 z-50 flex flex-col justify-center bg-black/90 text-white">
    <button className="absolute left-4 top-4 z-10 p-3" aria-label={"Save "+preview.name} onClick={onSave}>Save</button>
    <button className="absolute right-4 top-4 z-10 p-3" onClick={dismiss}>Close preview</button>
    {url && (preview.blob.type.startsWith("image/") ? <ZoomableImage thumbnail={preview.thumbnail} src={url} alt={preview.name} onDismiss={dismiss} /> :
      preview.blob.type.startsWith("video/") ? <PreviewVideo thumbnail={preview.thumbnail} className="mx-auto max-h-[80vh] max-w-full" src={url} /> : <audio className="mx-auto max-w-full" src={url} controls />)}
  </MotionPanel>}</AnimatePresence>;
}
