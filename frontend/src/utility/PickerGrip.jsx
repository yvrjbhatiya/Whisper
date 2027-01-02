import { useLayoutEffect, useRef } from "react";
import { motionAllowed, pullDistance, pullStart, shouldDismiss } from "../lib/motion";

export default function PickerGrip({ surface }) {
  const { slot, close, tall, resizePicker, holdTimeline } = surface;
  const label = surface.mode === "attachments" ? "attachments" : "picker";
  const drag = useRef(null);
  const frame = useRef(0);
  const moved = useRef(false);

  useLayoutEffect(() => {
    const node = slot.current;
    return () => {
      cancelAnimationFrame(frame.current);
      frame.current = 0;
      drag.current = null;
      if (node) {
        node.style.removeProperty("--drag-size");
        delete node.dataset.dragging;
      }
    };
  }, [slot]);

  const start = event => {
    if (!event.isPrimary || event.button !== 0 || drag.current) return;
    const node = slot.current;
    const height = node.clientHeight;
    if (!height) return;
    moved.current = false;
    node.style.setProperty("--drag-size", height + "px");
    holdTimeline();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = pullStart(event, height);
    node.dataset.dragging = "true";
  };

  const move = event => {
    const gesture = drag.current;
    if (gesture?.id !== event.pointerId) return;
    if (Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) > 5) moved.current = true;
    pullDistance(gesture, event);
    gesture.size = gesture.height + gesture.y - event.clientY;
    if (!frame.current) frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      if (drag.current === gesture) slot.current.style.setProperty("--drag-size", gesture.size + "px");
    });
  };

  const finish = event => {
    const gesture = drag.current;
    if (gesture?.id !== event.pointerId) return;
    cancelAnimationFrame(frame.current);
    frame.current = 0;
    drag.current = null;
    const node = slot.current;
    const down = shouldDismiss(gesture, event);
    const up = !tall && shouldDismiss(gesture, event, -1);
    const dismiss = down && !tall;
    delete node.dataset.dragging;
    node.dataset.motion = motionAllowed() ? (dismiss ? "close" : "snap") : "follow";
    node.style.removeProperty("--drag-size");
    if (dismiss) close();
    else if (up || down) resizePicker(up);
  };

  return <button type="button" className="composer-grip" onPointerDown={start}
    aria-label={(tall ? "Collapse " : "Expand ") + label}
    aria-expanded={Boolean(tall)}
    onClick={event => {
      if (!moved.current || event.detail === 0) {
        resizePicker(!tall);
      }
    }}
    onPointerMove={move} onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish}>
    <span className="h-1 w-8 rounded-full bg-ink-300 dark:bg-neutral-500" />
  </button>;
}
