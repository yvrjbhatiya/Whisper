import { useRef, useState } from "react";
import { FiMinus, FiPlus, FiRotateCcw } from "react-icons/fi";

export default function ZoomableImage({ src, alt }) {
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const pointers = useRef(new Map());
  const gesture = useRef(null);
  const scale = (value) => Math.min(4, Math.max(1, value));
  const updateZoom = (value) => {
    const next = scale(value);
    setZoom(next);
    if (next === 1) setOffset({ x: 0, y: 0 });
  };
  const down = (event) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const points = [...pointers.current.values()];
    gesture.current = points.length > 1
      ? { distance: Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y), zoom }
      : { x: event.clientX, y: event.clientY, offset };
  };
  const move = (event) => {
    if (!pointers.current.has(event.pointerId)) return;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const points = [...pointers.current.values()];
    if (points.length === 2 && gesture.current?.distance) {
      updateZoom(gesture.current.zoom * Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y) / gesture.current.distance);
    } else if (points.length === 1 && zoom > 1 && gesture.current?.offset) {
      const limitX = event.currentTarget.clientWidth * (zoom - 1) / 2;
      const limitY = event.currentTarget.clientHeight * (zoom - 1) / 2;
      setOffset({ x: Math.max(-limitX, Math.min(limitX, gesture.current.offset.x + event.clientX - gesture.current.x)), y: Math.max(-limitY, Math.min(limitY, gesture.current.offset.y + event.clientY - gesture.current.y)) });
    }
  };
  const up = (event) => { pointers.current.delete(event.pointerId); gesture.current = null; };
  return <div className="relative flex min-h-0 flex-1 flex-col">
    <div className="flex min-h-0 flex-1 touch-none items-center justify-center overflow-hidden px-4" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onDoubleClick={() => { setOffset({ x: 0, y: 0 }); updateZoom(zoom > 1 ? 1 : 2); }} onWheel={(event) => { event.preventDefault(); updateZoom(zoom + (event.deltaY < 0 ? 0.25 : -0.25)); }}>
      <img src={src} alt={alt} draggable="false" className="pointer-events-none max-h-full max-w-full select-none object-contain" style={{ transform: `translate(${offset.x}px, ${offset.y}px) scale(${zoom})` }} />
    </div>
    <div className="flex justify-center gap-2 pb-[calc(var(--safe-bottom)+1rem)] pt-2">
      <button type="button" onClick={() => updateZoom(zoom - 0.5)} aria-label="Zoom out" disabled={zoom <= 1} className="grid h-11 w-11 place-items-center rounded-full bg-white/10 disabled:opacity-40"><FiMinus /></button>
      <button type="button" onClick={() => { setOffset({ x: 0, y: 0 }); updateZoom(1); }} aria-label="Reset zoom" className="flex h-11 items-center gap-2 rounded-full bg-white/10 px-4 text-sm"><FiRotateCcw />{Math.round(zoom * 100)}%</button>
      <button type="button" onClick={() => updateZoom(zoom + 0.5)} aria-label="Zoom in" disabled={zoom >= 4} className="grid h-11 w-11 place-items-center rounded-full bg-white/10 disabled:opacity-40"><FiPlus /></button>
    </div>
  </div>;
}
