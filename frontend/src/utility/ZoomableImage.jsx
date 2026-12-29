import { useLayoutEffect, useRef, useState } from "react";
import { animate, motion as Motion, useIsPresent, useMotionValue } from "framer-motion";
import { motionAllowed, motionTiming } from "../lib/motion";
import { FiMinus, FiPlus, FiRotateCcw } from "react-icons/fi";

export default function ZoomableImage({ src, alt, thumbnail, onDismiss }) {
  const [zoom, setZoom] = useState(1);
  const x = useMotionValue(0);
  const y = useMotionValue(0);
  const magnification = useMotionValue(1);
  const stage = useRef(null);
  const photo = useRef(null);
  const present = useIsPresent();
  useLayoutEffect(() => {
    const node = stage.current;
    if (!node || !motionAllowed()) return;
    const from = thumbnail?.isConnected && thumbnail.getBoundingClientRect();
    const to = photo.current?.getBoundingClientRect();
    if (!from?.width || !to?.width || !to.height || magnification.get() !== 1) return;
    const dx = from.left + from.width / 2 - to.left - to.width / 2;
    const dy = from.top + from.height / 2 - to.top - to.height / 2;
    const ratio = Math.min(from.width / to.width, from.height / to.height);
    const small = { transform: `translate(${dx}px,${dy}px) scale(${ratio})` };
    const full = { transform: "none" };
    const animation = node.animate(present ? [small, full] : [full, small], {
      duration: motionTiming.media, easing: motionTiming.easeOut, fill: present ? "none" : "forwards",
    });
    return () => animation.cancel();
  }, [present, thumbnail, magnification]);
  const pointers = useRef(new Map());
  const gesture = useRef(null);
  const scale = (value) => Math.min(4, Math.max(1, value));
  const updateZoom = (value) => {
    const next = scale(value);
    magnification.set(next);
    setZoom(next);
    if (next === 1) { x.set(0); y.set(0); }
  };
  const down = (event) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const points = [...pointers.current.values()];
    x.stop(); y.stop();
    gesture.current = points.length > 1
      ? { distance: Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y), zoom: magnification.get() }
      : { x: event.clientX, y: event.clientY, startX: x.get(), startY: y.get(), time: event.timeStamp };
  };
  const move = (event) => {
    if (!pointers.current.has(event.pointerId)) return;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const points = [...pointers.current.values()];
    if (points.length === 2 && gesture.current?.distance) {
      magnification.set(scale(gesture.current.zoom * Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y) / gesture.current.distance));
    } else if (points.length === 1 && gesture.current?.time != null) {
      const factor = magnification.get() - 1;
      if (factor > 0) {
        const limitX = photo.current.clientWidth * factor / 2;
        const limitY = photo.current.clientHeight * factor / 2;
        x.set(Math.max(-limitX, Math.min(limitX, gesture.current.startX + event.clientX - gesture.current.x)));
        y.set(Math.max(-limitY, Math.min(limitY, gesture.current.startY + event.clientY - gesture.current.y)));
      } else if (onDismiss) {
        y.set(Math.max(0, event.clientY - gesture.current.y));
      }
    }
  };
  const up = (event) => {
    if (!pointers.current.delete(event.pointerId)) return;
    const g = gesture.current;
    const distance = g && event.clientY - g.y;
    const dismiss = event.type === "pointerup" && magnification.get() === 1 && distance > 20 &&
      distance > Math.abs(event.clientX - g.x) && (distance > 90 || distance / Math.max(1, event.timeStamp - g.time) > .65);
    const remaining = pointers.current.values().next().value;
    gesture.current = remaining ? { ...remaining, startX: x.get(), startY: y.get(), time: event.timeStamp } : null;
    setZoom(magnification.get());
    if (dismiss) return onDismiss?.();
    if (magnification.get() === 1) {
      x.set(0);
      if (motionAllowed()) animate(y, 0, { type: "spring", stiffness: 450, damping: 42 });
      else y.set(0);
    }
  };
  return <div className="relative flex min-h-0 flex-1 flex-col">
    <div ref={stage} className="flex min-h-0 flex-1 touch-none items-center justify-center overflow-hidden px-4" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onDoubleClick={() => updateZoom(zoom > 1 ? 1 : 2)} onWheel={(event) => updateZoom(zoom + (event.deltaY < 0 ? 0.25 : -0.25))}>
      <Motion.img ref={photo} src={src} alt={alt} draggable="false" className="pointer-events-none max-h-full max-w-full select-none object-contain" style={{ x, y, scale: magnification }} />
    </div>
    <div className="flex justify-center gap-2 pb-[calc(var(--safe-bottom)+1rem)] pt-2">
      <button type="button" onClick={() => updateZoom(zoom - 0.5)} aria-label="Zoom out" disabled={zoom <= 1} className="grid h-11 w-11 place-items-center rounded-full bg-white/10 disabled:opacity-40"><FiMinus /></button>
      <button type="button" onClick={() => updateZoom(1)} aria-label="Reset zoom" className="flex h-11 items-center gap-2 rounded-full bg-white/10 px-4 text-sm"><FiRotateCcw />{Math.round(zoom * 100)}%</button>
      <button type="button" onClick={() => updateZoom(zoom + 0.5)} aria-label="Zoom in" disabled={zoom >= 4} className="grid h-11 w-11 place-items-center rounded-full bg-white/10 disabled:opacity-40"><FiPlus /></button>
    </div>
  </div>;
}
