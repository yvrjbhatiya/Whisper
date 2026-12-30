import { useRef } from "react";
import { animate, motion as Motion, useIsPresent, useMotionValue, useReducedMotion } from "framer-motion";
import { curves, motionAllowed, motionTiming, pullDistance, pullStart, settleSpring, shouldDismiss } from "../lib/motion";

export default function SheetPanel({ panelRef, busy, onClose, children, style, ...props }) {
  const present = useIsPresent();
  const reduce = useReducedMotion() || document.hidden;
  const mobile = window.matchMedia("(max-width: 639px)").matches;
  const dragging = useRef(null);
  const y = useMotionValue(0);
  const start = event => {
    if (busy || !present || !event.isPrimary || event.button !== 0 || dragging.current) return;
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    y.stop();
    dragging.current = { ...pullStart(event, handle.parentElement.clientHeight), start: y.get() };
  };
  const move = event => {
    const drag = dragging.current;
    if (drag?.id !== event.pointerId) return;
    const distance = pullDistance(drag, event);
    y.set(Math.min(drag.height, Math.max(0, drag.start + (distance || event.clientY - drag.y))));
  };
  const finish = event => {
    const drag = dragging.current;
    if (drag?.id !== event.pointerId) return;
    dragging.current = null;
    if (!busy && present && shouldDismiss(drag, event)) return onClose();
    if (motionAllowed()) animate(y, 0, settleSpring);
    else y.set(0);
  };
  const collapsed = mobile ? { opacity: 0, y: 20 } : { opacity: 0, scale: .98 };
  return <Motion.section ref={panelRef} {...props} inert={present ? undefined : ""}
    style={{ ...style, y }} initial={reduce ? false : collapsed}
    animate={{ opacity: 1, y: 0, scale: 1 }}
    transition={{ duration: reduce ? 0 : (mobile ? motionTiming.sheet : motionTiming.modal) / 1000, ease: curves.enter }}
    exit={{ ...collapsed, y: mobile ? Math.max(y.get(), 20) + 12 : 0,
      transition: { duration: reduce ? 0 : motionTiming.close / 1000, ease: curves.exit } }}>
    <div aria-hidden="true" className="mx-auto -mt-2 mb-1 grid h-5 w-24 touch-none cursor-grab place-items-center sm:hidden"
      onPointerDown={start} onPointerMove={move} onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish}>
      <div className="h-1 w-8 rounded-full bg-fog-300 dark:bg-white/20" />
    </div>
    {children}
  </Motion.section>;
}
