let preference;

export function motionAllowed() {
  preference ??= window.matchMedia("(prefers-reduced-motion: reduce)");
  return !document.hidden && !preference.matches;
}

export function animateInteraction(element, frames, duration) {
  if (!element?.animate || !motionAllowed()) return;
  return element.animate(frames, { duration, easing: "cubic-bezier(.2,.75,.3,1)" });
}

export function createArrivalQueue() {
  const pending = new Map();
  return {
    mark(id, now) {
      if (pending.size >= 64) pending.delete(pending.keys().next().value);
      pending.set(String(id), now + 1500);
    },
    take(id, now) {
      const deadline = pending.get(String(id));
      pending.delete(String(id));
      return deadline > now;
    },
    clear() { pending.clear(); },
  };
}
