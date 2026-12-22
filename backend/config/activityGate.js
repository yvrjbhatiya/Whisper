// Serialize account cleanup against in-flight requests and socket handlers.
let active = 0;
let exclusive = Promise.resolve();
let releaseWaiters = [];

exports.enter = async () => {
  // Check again after the await: another exclusive operation may have queued.
  for (;;) {
    const barrier = exclusive;
    await barrier;
    if (barrier === exclusive) break;
  }
  active++;
  let done = false;
  return () => {
    if (done) return;
    done = true;
    if (--active === 0) releaseWaiters.splice(0).forEach((resolve) => resolve());
  };
};

exports.runExclusive = async (operation) => {
  const previous = exclusive;
  let release;
  exclusive = new Promise((resolve) => { release = resolve; });
  await previous;
  try {
    if (active) await new Promise((resolve) => releaseWaiters.push(resolve));
    return await operation();
  } finally { release(); }
};
