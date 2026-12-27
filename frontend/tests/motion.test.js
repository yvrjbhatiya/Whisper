import assert from "node:assert/strict";
import test from "node:test";
import { createArrivalQueue } from "../src/lib/motion.js";

test("only a recently signalled arrival can animate, once per row", () => {
  const arrivals = createArrivalQueue();
  assert.equal(arrivals.take("cached", 100), false);
  arrivals.mark("live", 100);
  arrivals.mark("live", 101);
  assert.equal(arrivals.take("live", 120), true);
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
