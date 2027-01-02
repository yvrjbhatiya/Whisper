import { useRef } from "react";
import { FiCornerUpLeft } from "react-icons/fi";
import { REPLY_THRESHOLD, replyOffset, shouldReply } from "../lib/swipeReply";
import { isSystemEdge, swipeAxis } from "../lib/filterSwipe";
import { tapHaptic } from "../lib/feedback";
import { motionAllowed, motionTiming, springOffsets } from "../lib/motion";

const translate = x => `translate3d(${x}px,0,0)`;

export default function SwipeToReply({ children, disabled, onReply, onSwipeStart, canReply }) {
  const body = useRef(null);
  const hint = useRef(null);
  const drag = useRef(null);
  const suppressClick = useRef(false);

  const settle = () => {
    const node = body.current;
    const icon = hint.current;
    const offset = drag.current?.offset;
    drag.current = null;
    if (!offset) return;
    node.style.transform = "";
    if (icon) icon.style.opacity = "0";
    if (!motionAllowed()) return;
    const frames = springOffsets(offset, 0);
    node.animate(frames.map(x => ({ transform: translate(x) })),
      { duration: motionTiming.snap, easing: "linear" });
    icon?.animate(frames.map(x => ({
      opacity: Math.min(1, x / REPLY_THRESHOLD),
      transform: translate(x * .3) + " scale(" + (.75 + .25 * Math.min(1, x / REPLY_THRESHOLD)) + ")",
    })), { duration: motionTiming.snap, easing: "linear" });
  };
  const start = event => {
    suppressClick.current = false;
    if (!event.isPrimary) return settle();
    if (disabled || event.button !== 0 || !event.currentTarget.contains(event.target) ||
        (event.pointerType !== "mouse" && isSystemEdge(event.clientX, window.innerWidth))) return;
    const interactive = event.target.closest("button, a, input, textarea, [role='slider']");
    if (interactive && !interactive.hasAttribute("data-reply-swipe")) return;
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
  };
  const move = event => {
    const g = drag.current;
    if (g?.id !== event.pointerId) return;
    const dx = event.clientX - g.x;
    const dy = event.clientY - g.y;
    if (disabled || (event.pointerType === "mouse" && !event.buttons)) return settle();
    if (!g.locked) {
      const axis = swipeAxis(dx, dy);
      if (!axis) return;
      if (axis !== "horizontal" || dx < 0 || canReply?.() === false) return settle();
      event.currentTarget.setPointerCapture(event.pointerId);
      onSwipeStart?.();
      g.locked = true;
      suppressClick.current = true;
      for (const node of [body.current, hint.current]) node?.getAnimations?.().forEach(run => run.cancel());
    }
    g.offset = replyOffset(dx);
    body.current.style.transform = g.offset ? translate(g.offset) : "";
    if (hint.current) {
      const progress = Math.min(1, g.offset / REPLY_THRESHOLD);
      hint.current.style.opacity = String(progress);
      hint.current.style.transform = translate(g.offset * .3) + " scale(" + (.75 + .25 * progress) + ")";
    }
    if (!g.signalled && shouldReply(dx, dy, false)) {
      g.signalled = true;
      tapHaptic();
    }
  };
  const finish = event => {
    const g = drag.current;
    if (g?.id !== event.pointerId) return;
    const reply = !disabled && g.locked && event.type === "pointerup" &&
      shouldReply(event.clientX - g.x, event.clientY - g.y, false) && canReply?.() !== false;
    settle();
    if (reply) onReply?.();
  };
  return <div className="relative max-w-full" style={{ touchAction: "pan-y pinch-zoom" }}
    onPointerDownCapture={start} onPointerMoveCapture={move} onPointerUpCapture={finish}
    onPointerCancelCapture={finish} onLostPointerCapture={event => { if (event.target === event.currentTarget) finish(event); }}
    onClickCapture={event => {
      if (event.detail && suppressClick.current) { event.preventDefault(); event.stopPropagation(); }
      suppressClick.current = false;
    }}>
    {!disabled && <span aria-hidden="true" className="pointer-events-none absolute left-0 top-1/2 -translate-y-1/2">
      <span ref={hint} className="grid h-8 w-8 place-items-center rounded-full bg-fog-200 text-ink-700 opacity-0 dark:bg-coal-raised dark:text-white"><FiCornerUpLeft size={18} /></span>
    </span>}
    <div ref={body}>{children}</div>
  </div>;
}
