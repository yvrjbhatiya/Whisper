let preference;
export const motionTiming = { screen: 210, media: 260, snap: 245, easeOut: "cubic-bezier(.2,.75,.3,1)" };

export function motionAllowed() {
  preference ??= window.matchMedia("(prefers-reduced-motion: reduce)");
  return !document.hidden && !preference.matches;
}

export function animateInteraction(element, frames, duration) {
  if (!element?.animate || !motionAllowed()) return;
  return element.animate(frames, { duration, easing: motionTiming.easeOut });
}

export function springOffsets(start, end, velocity = 0) {
  const distance = end - start;
  const seconds = motionTiming.snap / 1000;
  const speed = distance ? Math.max(0, Math.min(24, velocity / distance)) : 0;
  const progress = t => 1 - (1 + (24 - speed) * t) * Math.exp(-24 * t);
  const final = progress(seconds);
  return Array.from({ length: 16 }, (_, i) => start + distance * progress(seconds * i / 15) / final);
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
