import { useEffect, useRef, useState } from "react";
import { useReducedMotion } from "framer-motion";
import { FiPause, FiPlay } from "react-icons/fi";

export default function useGifPlayback(blob, surface, controls = false) {
  const reduced = useReducedMotion();
  const [paused,setPaused] = useState(Boolean(reduced));
  const resume = useRef(null);
  useEffect(() => {
    if (reduced) setPaused(true);
  },[reduced]);
  useEffect(() => {
    if (!blob || !surface.current) return;
    const canvas = surface.current;
    let decoder, timer, disposed = false, visible = false, stopped = false;
    let drawing = false, index = 0, drawn = false;
    let fallback, url;
    const paintFallback = () => {
      const ctx = canvas.getContext("2d");
      ctx.clearRect(0,0,canvas.width,canvas.height);
      canvas.style.background = stopped || !visible || document.hidden ? "" : `center / contain no-repeat url("${url}")`;
      if (!canvas.style.background && fallback.naturalWidth) ctx.drawImage(fallback,0,0,canvas.width,canvas.height);
    };
    const draw = async () => {
      timer = null;
      if (fallback && !disposed) return paintFallback();
      if (disposed || drawing || !visible || document.hidden || (stopped && drawn)) return;
      drawing = true;
      try {
        if (!decoder) {
          decoder = new window.ImageDecoder({data:blob.stream(),type:"image/gif",preferAnimation:true});
          await decoder.completed;
        }
        const count = decoder.tracks.selectedTrack.frameCount;
        const {image} = await decoder.decode({frameIndex:index});
        try {
          if (disposed || (stopped && drawn)) return;
          if (!drawn) {
            const scale = Math.min(1,1280 / Math.max(image.displayWidth,image.displayHeight));
            canvas.width = Math.max(1,Math.round(image.displayWidth*scale));
            canvas.height = Math.max(1,Math.round(image.displayHeight*scale));
          }
          const ctx = canvas.getContext("2d");
          ctx.clearRect(0,0,canvas.width,canvas.height);
          ctx.drawImage(image,0,0,canvas.width,canvas.height);
          drawn = true;
          index = (index+1) % count;
          if (count > 1 && !stopped && visible && !document.hidden)
            timer = setTimeout(draw,Math.max(34,(image.duration || 100000)/1000));
        } finally { image.close(); }
      } catch {
        if (disposed) return;
        fallback = new Image();
        fallback.onload = () => {
          if (disposed) return;
          canvas.width = fallback.naturalWidth;
          canvas.height = fallback.naturalHeight;
          paintFallback();
        };
        url = URL.createObjectURL(blob);
        fallback.src = url;
      }
      finally { drawing = false; }
    };
    const sync = () => { clearTimeout(timer); void draw(); };
    resume.current = value => { stopped = value; sync(); };
    const observer = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; sync(); });
    observer.observe(canvas);
    document.addEventListener("visibilitychange",sync);
    return () => {
      disposed = true;
      clearTimeout(timer);
      decoder?.close();
      observer.disconnect();
      document.removeEventListener("visibilitychange",sync);
      resume.current = null;
      if (url) URL.revokeObjectURL(url);
      canvas.style.background = "";
    };
  },[blob,surface]);
  useEffect(() => { resume.current?.(paused); },[paused,blob]);
  const control = controls && blob && <button type="button" aria-label={paused ? "Resume GIF" : "Pause GIF"}
    className="absolute bottom-0 left-0 z-10 grid h-11 w-11 place-items-center text-white"
    onClick={event => { event.stopPropagation(); setPaused(value=>!value); }}>
    {paused ? <FiPlay size={26} className="rounded-full bg-black/60 p-1"/> :
      <FiPause size={26} className="rounded-full bg-black/60 p-1"/>}
  </button>;
  return control;
}
