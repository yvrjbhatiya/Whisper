import { flushSync } from "react-dom";
import { motionAllowed, motionTiming } from "./motion";

let pending;

export function navigateScreen(direction, change) {
  pending?.commit();
  pending?.transition.skipTransition();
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
  root.style.setProperty("--screen-duration", motionTiming.screen + "ms");
  const transition = document.startViewTransition(commit);
  pending = { transition, commit };
  transition.finished.finally(() => {
    if (pending?.transition !== transition) return;
    pending = null;
    delete root.dataset.navigation;
    root.style.removeProperty("--screen-duration");
  });
}
