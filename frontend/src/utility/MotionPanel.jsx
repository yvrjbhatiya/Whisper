import { motion, useIsPresent, useReducedMotion } from "framer-motion";
import { createPortal } from "react-dom";

export default function MotionPanel({ as = "div", portal = false, duration = .17, origin, fromScale = .985, children, style, ...props }) {
  const present = useIsPresent();
  const reduce = useReducedMotion() || document.hidden;
  const Tag = as === "button" ? motion.button : motion.div;
  const collapsed = { opacity: 0, scale: reduce ? 1 : fromScale };
  const panel = <Tag {...props} initial={collapsed} animate={{ opacity: 1, scale: 1 }}
    exit={{ ...collapsed, transition: { duration: reduce ? 0 : duration, ease: "easeIn" } }}
    transition={{ duration: reduce ? 0 : duration, ease: "easeOut" }}
    inert={present ? undefined : ""} aria-hidden={present ? props["aria-hidden"] : true}
    style={{ ...style, transformOrigin: origin, pointerEvents: present ? style?.pointerEvents : "none" }}>
    {children}
  </Tag>;
  return portal ? createPortal(panel, document.body) : panel;
}
