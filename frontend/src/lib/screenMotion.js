import { flushSync } from "react-dom";
import { motionAllowed, motionTiming } from "./motion";

let pending;

export function finishNavigation() {
  const previous = pending;
  if (!previous) return;
  previous.commit();
  previous.transition.skipTransition();
  previous.clear();
}

export function navigateScreen(direction, change) {
  finishNavigation();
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
  root.style.setProperty("--screen-duration", (direction === "back" ? motionTiming.close : motionTiming.screen) + "ms");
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
