import assert from "node:assert/strict";
import test from "node:test";
import { isSystemEdge, swipeAxis, swipeOffset, swipeStep } from "../src/lib/filterSwipe.js";

test("filter swipes lock horizontally and leave vertical scrolling and system edges available", () => {
  assert.equal(swipeAxis(8, 4), null);
  assert.equal(swipeAxis(25, 8), "horizontal");
  assert.equal(swipeAxis(10, 26), "vertical");
  assert.equal(isSystemEdge(22, 390), true);
  assert.equal(isSystemEdge(368, 390), true);
  assert.equal(isSystemEdge(180, 390), false);
});

test("release requires distance or forward velocity and the outer edges resist dragging", () => {
  assert.equal(swipeStep(-140, 390, 0), 1);
  assert.equal(swipeStep(31, 390, .6), -1);
  assert.equal(swipeStep(31, 390, -.7), 0);
  assert.equal(swipeStep(-30, 390, -.1), 0);
  assert.equal(swipeOffset(-195, 390, true, true), -.5);
  assert.ok(swipeOffset(-195, 390, true, false) > -.1);
  assert.ok(swipeOffset(195, 390, false, true) < .1);
});
