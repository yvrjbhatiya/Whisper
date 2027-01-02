let preference;
export const motionTiming = {
  press: 95, icon: 110, message: 130, send: 150, tab: 135, menu: 150, reaction: 175, chat: 240,
  panelOpen: 200, panelClose: 165, close: 180, modal: 200, screen: 220, snap: 245, sheet: 250, media: 260,
  easeOut: "cubic-bezier(.16,1,.3,1)", easeIn: "cubic-bezier(.4,0,1,1)", easeChange: "cubic-bezier(.4,0,.2,1)",
};
export const curves = { enter: [.16, 1, .3, 1], exit: [.4, 0, 1, 1], change: [.4, 0, .2, 1] };
export const settleSpring = { type: "spring", stiffness: 500, damping: 44, restDelta: .35 };

// A virtual row can still be mounted in overscan, outside the visible timeline.
export function thumbnailTransform(from, to, bounds) {
  if (!from?.width || !from.height || !to?.width || !to.height ||
      from.bottom <= bounds.top || from.top >= bounds.bottom ||
      from.right <= bounds.left || from.left >= bounds.right) return null;
  const dx = from.left + from.width / 2 - to.left - to.width / 2;
  const dy = from.top + from.height / 2 - to.top - to.height / 2;
  const scale = Math.min(from.width / to.width, from.height / to.height);
  return `translate(${dx}px,${dy}px) scale(${scale})`;
}

export function pullStart(event, height) {
  return { id: event.pointerId, x: event.clientX, y: event.clientY, last: event.clientY,
    time: event.timeStamp, speed: 0, height };
}

export function pullDistance(drag, event) {
  const dt = event.timeStamp - drag.time;
  if (event.clientY !== drag.last && dt > 0) {
    const velocity = (event.clientY - drag.last) / dt;
    drag.speed = dt > 80 ? velocity : .75 * velocity + .25 * drag.speed;
    drag.time = event.timeStamp;
    drag.last = event.clientY;
  }
  return Math.max(0, event.clientY - drag.y);
}

export function shouldDismiss(drag, event, direction = 1) {
  if (event.type !== "pointerup" || event.pointerId !== drag.id) return false;
  pullDistance(drag, event);
  const distance = direction * (event.clientY - drag.y);
  const speed = event.timeStamp - drag.time < 90 ? direction * drag.speed : 0;
  return distance > Math.abs(event.clientX - drag.x) * 1.2 && speed > -.45 &&
    (distance >= Math.min(90, Math.max(42, drag.height * .24)) || (distance > 20 && speed >= .55));
}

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
  const consumed = new Set();
  return {
    mark(id, now) {
      if (!id || consumed.has(String(id)) || pending.has(String(id))) return;
      if (pending.size >= 64) pending.delete(pending.keys().next().value);
      pending.set(String(id), now + 1500);
    },
    take(id, now) {
      const deadline = pending.get(String(id));
      pending.delete(String(id));
      if (deadline) {
        if (consumed.size >= 128) consumed.delete(consumed.values().next().value);
        consumed.add(String(id));
      }
      return deadline > now;
    },
    clear() { pending.clear(); consumed.clear(); },
  };
}
