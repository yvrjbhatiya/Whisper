import { useEffect, useRef } from "react";
import { motion as Motion, useDragControls, useReducedMotion, useMotionValue, useMotionValueEvent, useTransform } from "framer-motion";
import { Capacitor } from "@capacitor/core";
import { Haptics, ImpactStyle } from "@capacitor/haptics";
import { FiCornerUpLeft } from "react-icons/fi";
import { MAX_DRAG_DISTANCE, REPLY_THRESHOLD, replyOffset, shouldReply } from "../lib/swipeReply";

export default function SwipeToReply({ children, disabled, onReply, onSwipeStart, canReply }) {
  const controls = useDragControls();
  const reduced = useReducedMotion();
  const x = useMotionValue(0);
  const correction = useTransform(x, (value) => replyOffset(value) - value);
  const opacity = useTransform(x, [0, 12, REPLY_THRESHOLD], [0, 0, 1]);
  const scale = useTransform(x, [0, REPLY_THRESHOLD], [0.7, 1]);
  const indicatorX = useTransform(x, (value) => replyOffset(value) * 0.3);
  const dragging = useRef(false);
  const vibrated = useRef(false);
  const suppressClick = useRef(false);
  const clickTimer = useRef(null);
  useEffect(() => () => clearTimeout(clickTimer.current), []);

  useMotionValueEvent(x, "change", (value) => {
    if (!dragging.current || vibrated.current || value < REPLY_THRESHOLD) return;
    vibrated.current = true;
    if (Capacitor.isNativePlatform()) Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
    else { try { navigator.vibrate?.(12); } catch { /* empty */ } }
  });
  const start = (event) => {
    if (disabled || event.button !== 0 || !event.currentTarget.contains(event.target)) return;
    const interactive = event.target.closest("button, a, input, textarea, [role='slider']");
    if (interactive && !interactive.hasAttribute("data-reply-swipe")) return;
    controls.start(event);
  };
  return <div className="relative max-w-full" onPointerDownCapture={start} onClickCapture={(event) => {
    if (suppressClick.current) { event.preventDefault(); event.stopPropagation(); suppressClick.current = false; }
  }}>
    {!disabled && <span aria-hidden="true" className="pointer-events-none absolute left-0 top-1/2 -translate-y-1/2"><Motion.span style={{ opacity, scale, x: indicatorX }} className="grid h-8 w-8 place-items-center rounded-full bg-fog-200 text-ink-700 dark:bg-coal-raised dark:text-white"><FiCornerUpLeft size={18} /></Motion.span></span>}
    <Motion.div drag={disabled ? false : "x"} dragControls={controls} dragListener={false} dragConstraints={{ left: 0, right: MAX_DRAG_DISTANCE }} dragElastic={0} dragMomentum={false} dragSnapToOrigin dragTransition={{ bounceStiffness: reduced ? 1000 : 500, bounceDamping: reduced ? 65 : 42 }} style={{ x, touchAction: "pan-y" }} onDragStart={() => { dragging.current = true; vibrated.current = false; onSwipeStart?.(); }} onDragEnd={(event, info) => {
      const triggered = shouldReply(info.offset.x, info.offset.y, event.type === "pointercancel") && (canReply?.() ?? true);
      dragging.current = false;
      suppressClick.current = true;
      clearTimeout(clickTimer.current);
      clickTimer.current = setTimeout(() => { suppressClick.current = false; }, 400);
      if (triggered) onReply?.();
    }}>
      <Motion.div style={{ x: correction }}>{children}</Motion.div>
    </Motion.div>
  </div>;
}
