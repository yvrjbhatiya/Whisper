import { useLayoutEffect, useRef } from "react";
import { motionAllowed, pullDistance, pullStart, shouldDismiss } from "../lib/motion";

export default function PickerGrip({ surface }) {
  const { slot, close, tall, resizePicker, holdTimeline } = surface;
  const picker = surface.mode === "emoji";
  const drag = useRef(null);
  const moved = useRef(false);

  useLayoutEffect(() => {
    const node = slot.current;
    return () => {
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
    const down = pullDistance(gesture, event);
    const distance = picker ? event.clientY - gesture.y : down;
    slot.current.style.setProperty("--drag-size", gesture.height - distance + "px");
  };

  const finish = event => {
    const gesture = drag.current;
    if (gesture?.id !== event.pointerId) return;
    drag.current = null;
    const node = slot.current;
    const down = shouldDismiss(gesture, event);
    const up = picker && !tall && shouldDismiss(gesture, event, -1);
    const dismiss = down && !tall;
    delete node.dataset.dragging;
    node.dataset.motion = motionAllowed() ? (dismiss ? "close" : "snap") : "follow";
    node.style.removeProperty("--drag-size");
    if (dismiss) close();
    else if (up || down) resizePicker(up);
  };

  return <button type="button" className="composer-grip" onPointerDown={start}
    aria-label={picker ? tall ? "Collapse picker" : "Expand picker" : "Close attachments"}
    aria-expanded={picker ? Boolean(tall) : undefined}
    onClick={event => {
      if (!moved.current || event.detail === 0) {
        if (picker) resizePicker(!tall);
        else close();
      }
    }}
    onPointerMove={move} onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish}>
    <span className="h-1 w-8 rounded-full bg-ink-300 dark:bg-neutral-500" />
  </button>;
}
