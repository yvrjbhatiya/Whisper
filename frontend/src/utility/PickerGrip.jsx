import { useLayoutEffect, useRef } from "react";

export default function PickerGrip({ slot, close }) {
  const drag = useRef(null);

  useLayoutEffect(() => {
    const node = slot.current;
    return () => {
      drag.current = null;
      if (node) {
        node.style.removeProperty("--pull");
        delete node.dataset.dragging;
      }
    };
  }, [slot]);

  const start = event => {
    if (!event.isPrimary || event.button !== 0 || drag.current) return;
    const node = slot.current;
    const height = node.clientHeight;
    if (!height) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { id: event.pointerId, y: event.clientY, time: event.timeStamp, height };
    node.dataset.dragging = "true";
  };

  const move = event => {
    const gesture = drag.current;
    if (gesture?.id !== event.pointerId) return;
    const distance = Math.min(gesture.height - 4, Math.max(0, event.clientY - gesture.y));
    slot.current.style.setProperty("--pull", distance + "px");
  };

  const finish = event => {
    const gesture = drag.current;
    if (gesture?.id !== event.pointerId) return;
    drag.current = null;
    const node = slot.current;
    const distance = event.clientY - gesture.y;
    const speed = distance / Math.max(1, event.timeStamp - gesture.time);
    const dismiss = event.type === "pointerup" && (distance >= Math.min(68, gesture.height * .25) ||
      (distance > 18 && speed > .55));
    delete node.dataset.dragging;
    node.dataset.motion = dismiss ? "close" : "snap";
    node.style.removeProperty("--pull");
    if (dismiss) close();
  };

  return <div className="composer-grip" aria-hidden="true" onPointerDown={start}
    onPointerMove={move} onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish}>
    <span className="h-1 w-8 rounded-full bg-ink-300 dark:bg-neutral-500" />
  </div>;
}
