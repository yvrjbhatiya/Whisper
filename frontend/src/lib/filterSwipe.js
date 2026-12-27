export function swipeAxis(dx, dy) {
  const x = Math.abs(dx);
  const y = Math.abs(dy);
  if (Math.max(x, y) < 10) return null;
  if (x > y * 1.3) return "horizontal";
  return y >= x || y >= 16 ? "vertical" : null;
}

export function swipeOffset(dx, width, canGoBack, canGoForward) {
  const fraction = Math.max(-1, Math.min(1, dx / width));
  if (dx > 0 ? canGoBack : canGoForward) return fraction;
  return fraction * .14;
}

export function swipeStep(dx, width, velocity) {
  const distance = Math.abs(dx);
  const sameDirection = Math.sign(dx) === Math.sign(velocity);
  return distance >= width * .28 || (distance >= 20 && sameDirection && Math.abs(velocity) >= .45)
    ? -Math.sign(dx)
    : 0;
}

export function isSystemEdge(x, width) {
  return x <= 28 || x >= width - 28;
}
