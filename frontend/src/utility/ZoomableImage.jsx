import useGifPlayback from "./useGifPlayback";
import { useLayoutEffect, useRef, useState } from "react";
import { animate, motion as Motion, useIsPresent, useMotionValue } from "framer-motion";
import { isSystemEdge } from "../lib/filterSwipe";
import { motionAllowed, motionTiming, pullDistance, pullStart, settleSpring, shouldDismiss, thumbnailTransform } from "../lib/motion";
import { FiMinus, FiPlus, FiRotateCcw } from "react-icons/fi";

function useThumbnailMotion(stage, media, thumbnail, magnification) {
  const present = useIsPresent();
  const active = useRef(null);
  const interrupted = useRef(null);
  useLayoutEffect(() => {
    const node = stage.current;
    const target = media.current;
    if (!present && target instanceof HTMLVideoElement) target.pause();
    if (!node || !target || !motionAllowed() || !thumbnail?.isConnected ||
        (magnification && magnification.get() !== 1)) return;
    const run = () => {
      if (!thumbnail.isConnected || !motionAllowed()) return;
      const clip = thumbnail.closest(".message-timeline")?.getBoundingClientRect() ||
        { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
      const transform = thumbnailTransform(thumbnail.getBoundingClientRect(), target.getBoundingClientRect(), clip);
      if (!transform) return;
      const small = { transform };
      const full = { transform: interrupted.current || "none" };
      interrupted.current = null;
      active.current = node.animate(present ? [small, full] : [full, small], {
        duration: motionTiming.media, easing: present ? motionTiming.easeOut : motionTiming.easeIn,
        fill: present ? "none" : "forwards",
      });
    };
    const pending = target instanceof HTMLVideoElement ? !target.videoWidth : target.complete === false;
    const event = target instanceof HTMLVideoElement ? "loadedmetadata" : "load";
    if (present && pending) target.addEventListener(event, run, { once: true });
    else if (!pending) run();
    return () => {
      target.removeEventListener(event, run);
      if (active.current?.playState === "running") interrupted.current = getComputedStyle(node).transform;
      active.current?.cancel();
    };
  }, [present, stage, media, thumbnail, magnification]);
  return present;
}

export function PreviewVideo({ thumbnail, ...props }) {
  const video = useRef(null);
  useThumbnailMotion(video, video, thumbnail);
  return <video ref={video} controls playsInline {...props} />;
}

export default function ZoomableImage({ src, alt, gif, thumbnail, onDismiss, immersive = false }) {
  const [zoom, setZoom] = useState(1);
  const x = useMotionValue(0);
  const y = useMotionValue(0);
  const magnification = useMotionValue(1);
  const stage = useRef(null);
  const photo = useRef(null);
  const playback = useGifPlayback(gif,photo,true);
  const present = useThumbnailMotion(stage, photo, thumbnail, magnification);
  const pointers = useRef(new Map());
  const gesture = useRef(null);
  const scale = (value) => Math.min(4, Math.max(1, value));
  const bounds = () => ({ width: photo.current.clientWidth, height: photo.current.clientHeight });
  const pan = (size, zoom, left, top) => {
    const limitX = size.width * (zoom - 1) / 2;
    const limitY = size.height * (zoom - 1) / 2;
    x.set(Math.max(-limitX, Math.min(limitX, left)));
    y.set(Math.max(-limitY, Math.min(limitY, top)));
  };
  const updateZoom = value => {
    const next = scale(value);
    x.stop(); y.stop();
    magnification.set(next);
    pan(bounds(), next, x.get(), y.get());
    setZoom(next);
  };
  const down = event => {
    if (!present || event.button !== 0 || pointers.current.size >= 2 ||
        (event.pointerType !== "mouse" && isSystemEdge(event.clientX, window.innerWidth))) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    x.stop(); y.stop();
    const size = bounds();
    const g = { ...pullStart(event, size.height), size, startX: x.get(), startY: y.get() };
    const [a,b] = pointers.current.values();
    if (b) {
      const rect = stage.current.getBoundingClientRect();
      g.centerX = rect.left + rect.width / 2;
      g.centerY = rect.top + rect.height / 2;
      g.zoom = magnification.get();
      g.originX = ((a.x + b.x) / 2 - g.centerX - g.startX) / g.zoom;
      g.originY = ((a.y + b.y) / 2 - g.centerY - g.startY) / g.zoom;
      g.distance = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
      g.pinched = true;
    }
    gesture.current = g;
  };
  const move = event => {
    const point = pointers.current.get(event.pointerId);
    if (!point) return;
    point.x = event.clientX;
    point.y = event.clientY;
    const g = gesture.current;
    const [a,b] = pointers.current.values();
    if (b) {
      const next = scale(g.zoom * Math.hypot(a.x - b.x, a.y - b.y) / g.distance);
      magnification.set(next);
      pan(g.size, next, (a.x + b.x) / 2 - g.centerX - g.originX * next,
        (a.y + b.y) / 2 - g.centerY - g.originY * next);
    } else if (magnification.get() > 1) {
      pan(g.size, magnification.get(), g.startX + point.x - g.x, g.startY + point.y - g.y);
    } else if (onDismiss && !g.pinched) {
      y.set(Math.max(0, g.startY + pullDistance(g, event)));
    }
  };
  const up = event => {
    if (!pointers.current.delete(event.pointerId)) return;
    const g = gesture.current;
    const remaining = pointers.current.values().next().value;
    gesture.current = remaining ? { ...remaining, pinched: true, size: g.size, startX: x.get(), startY: y.get() } : null;
    setZoom(magnification.get());
    if (remaining || magnification.get() > 1) return;
    if (!g.pinched && shouldDismiss(g, event) && onDismiss) return onDismiss();
    x.set(0);
    if (motionAllowed()) animate(y, 0, settleSpring);
    else y.set(0);
  };
  return <div className="relative flex min-h-0 flex-1 flex-col">
    <div ref={stage} className={`flex min-h-0 flex-1 touch-none items-center justify-center overflow-hidden ${immersive ? "" : "px-4"}`} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onLostPointerCapture={up} onDoubleClick={() => updateZoom(zoom > 1 ? 1 : 2)} onWheel={(event) => updateZoom(zoom + (event.deltaY < 0 ? 0.25 : -0.25))}>
      {gif ? <Motion.canvas ref={photo} aria-label={alt} className="pointer-events-none max-h-full w-full select-none object-contain sm:max-w-3xl" style={{x,y,scale:magnification}}/> :
      <Motion.img ref={photo} src={src} alt={alt} draggable="false" className={`pointer-events-none max-h-full max-w-full select-none object-contain ${immersive ? "w-full sm:max-w-3xl" : ""}`} style={{ x, y, scale: magnification }} />}
    </div>
    {playback}
    {!immersive && <div className="flex justify-center gap-2 pb-[calc(var(--safe-bottom)+1rem)] pt-2">
      <button type="button" onClick={() => updateZoom(zoom - 0.5)} aria-label="Zoom out" disabled={zoom <= 1} className="grid h-11 w-11 place-items-center rounded-full bg-white/10 disabled:opacity-40"><FiMinus /></button>
      <button type="button" onClick={() => updateZoom(1)} aria-label="Reset zoom" className="flex h-11 items-center gap-2 rounded-full bg-white/10 px-4 text-sm"><FiRotateCcw />{Math.round(zoom * 100)}%</button>
      <button type="button" onClick={() => updateZoom(zoom + 0.5)} aria-label="Zoom in" disabled={zoom >= 4} className="grid h-11 w-11 place-items-center rounded-full bg-white/10 disabled:opacity-40"><FiPlus /></button>
    </div>}
  </div>;
}
