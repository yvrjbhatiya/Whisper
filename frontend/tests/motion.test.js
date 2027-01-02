import assert from "node:assert/strict";
import test from "node:test";
import { createArrivalQueue, pullDistance, pullStart, shouldDismiss, springOffsets, thumbnailTransform } from "../src/lib/motion.js";

test("media returns to a visible thumbnail and fades for detached or overscanned rows", () => {
  const box = { left:0, top:60, bottom:600, right:360 };
  const target = { left:0, top:200, width:360, height:240 };
  const thumb = { left:180, top:100, right:360, bottom:220, width:180, height:120 };
  assert.equal(thumbnailTransform(thumb,target,box), "translate(90px,-160px) scale(0.5)");
  assert.equal(thumbnailTransform(null,target,box), null);
  assert.equal(thumbnailTransform({...thumb,top:600,bottom:720},target,box), null);
  assert.equal(thumbnailTransform({...thumb,top:-60,bottom:60},target,box), null);
  assert.equal(thumbnailTransform(thumb,{...target,width:0},box), null);
});

test("only a recently signalled arrival can animate, once per row", () => {
  const arrivals = createArrivalQueue();
  assert.equal(arrivals.take("cached", 100), false);
  arrivals.mark("live", 100);
  arrivals.mark("live", 101);
  assert.equal(arrivals.take("live", 120), true);
  arrivals.mark("live", 121);
  assert.equal(arrivals.take("live", 121), false);
  arrivals.mark("offscreen", 122);
  assert.equal(arrivals.take("offscreen", 2500), false);
});

test("burst hints stay bounded and a room change clears unconsumed arrivals", () => {
  const arrivals = createArrivalQueue();
  for (let id = 0; id < 65; id++) arrivals.mark(id, 0);
  assert.equal(arrivals.take(0, 10), false);
  assert.equal(arrivals.take(64, 10), true);
  arrivals.clear();
  assert.equal(arrivals.take(63, 20), false);
});

test("sheets distinguish flicks, cancellations, stale velocity and reversals", () => {
  const point = (clientY, timeStamp, type = "pointerup", clientX = 0) =>
    ({ pointerId: 1, clientX, clientY, timeStamp, type });
  const start = () => pullStart(point(0, 0), 300);
  assert.equal(shouldDismiss(start(), point(-34, 20), -1), true);
  assert.equal(shouldDismiss(start(), point(-34, 220), -1), false);
  assert.equal(shouldDismiss(start(), point(-85, 320), -1), true);
  assert.equal(shouldDismiss(start(), point(-85, 40, "pointercancel"), -1), false);
  assert.equal(shouldDismiss(start(), point(-85, 40, "pointerup", 100), -1), false);
  assert.equal(shouldDismiss(start(), point(34, 20)), true);
  assert.equal(shouldDismiss(start(), point(34, 220)), false);
  assert.equal(shouldDismiss(start(), point(85, 320)), true);
  assert.equal(shouldDismiss(start(), point(85, 40, "pointercancel")), false);
  assert.equal(shouldDismiss(start(), point(85, 40, "pointerup", 100)), false);
  const paused = start();
  pullDistance(paused, point(34, 20));
  assert.equal(shouldDismiss(paused, point(34, 200)), false);
  const reversed = start();
  pullDistance(reversed, point(145, 110));
  assert.equal(shouldDismiss(reversed, point(93, 130)), false);
});

test("swipe springs settle without overshoot for both directions", () => {
  for (const [start, end, speed] of [[-.4, -1, -1.8], [.4, 1, 15], [76, 0, 0]]) {
    const frames = springOffsets(start, end, speed);
    assert.equal(frames[0], start);
    assert.equal(frames.at(-1), end);
    assert.ok(frames.every((n, i) => i === 0 || Math.abs(n-end) <= Math.abs(frames[i-1]-end)));
  }
});
