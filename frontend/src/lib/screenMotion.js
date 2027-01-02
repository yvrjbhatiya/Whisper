import { flushSync } from "react-dom";
import { motionAllowed, motionTiming } from "./motion";

let pending, chatMotion;

export function finishNavigation() {
  chatMotion?.cancel();
  chatMotion = undefined;
  const previous = pending;
  if (!previous) return;
  previous.commit();
  previous.transition.skipTransition();
  previous.clear();
}

export function navigateScreen(direction, change) {
  finishNavigation();
  // Keep the live timeline visible as local history becomes ready. A view
  // transition would freeze the empty wallpaper for the whole slide.
  if (direction === "chat" || direction === "chat-back") {
    flushSync(change);
    if (!motionAllowed()) return;
    const screen = document.querySelector(".h-app");
    const slide = screen?.animate?.([
      { opacity: .72, transform: direction === "chat" ? "translateX(12px)" : "translateX(-12px)" },
      { opacity: 1, transform: "translateX(0)" },
    ], { duration: motionTiming.chat, easing: motionTiming.easeOut });
    chatMotion = slide;
    if (slide) slide.onfinish = () => {
      if (chatMotion === slide) chatMotion = undefined;
    };
    return;
  }
  if (!document.startViewTransition || !motionAllowed()) {
    change();
    return;
  }
  const root = document.documentElement;
  let committed = false;
  const commit = () => {
    if (committed) return;
    committed = true;
    flushSync(change);
  };
  root.dataset.navigation = direction;
  root.style.setProperty("--screen-duration", (direction.endsWith("back") ? motionTiming.close : motionTiming.screen) + "ms");
  let transition;
  const clear = () => {
    if (pending && pending.transition !== transition) return;
    pending = null;
    delete root.dataset.navigation;
    root.style.removeProperty("--screen-duration");
  };
  try {
    transition = document.startViewTransition(commit);
    pending = { transition, commit, clear };
    transition.ready.catch(() => {});
    transition.finished.then(clear, clear);
  } catch {
    clear();
    commit();
  }
}
