export const REPLY_THRESHOLD = 64;
export const MAX_REPLY_OFFSET = 100;
export const MAX_DRAG_DISTANCE = REPLY_THRESHOLD + (MAX_REPLY_OFFSET - REPLY_THRESHOLD) * 4;
export function replyOffset(distance) {
  return Math.min(MAX_REPLY_OFFSET, distance <= REPLY_THRESHOLD ? Math.max(0, distance) : REPLY_THRESHOLD + (distance - REPLY_THRESHOLD) * 0.25);
}
export function shouldReply(x, y, cancelled) {
  return !cancelled && x >= REPLY_THRESHOLD && x > Math.abs(y) * 1.2;
}
