let active = 0;
let exclusive = Promise.resolve();
let releaseWaiters = [];

exports.enter = async () => {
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

exports.enterHttp = async (res, next) => {
  const leave = await exports.enter();
  if (res.destroyed || res.closed || res.writableEnded) {
    leave();
    return;
  }
  const release = () => {
    res.off("finish", release);
    res.off("close", release);
    leave();
  };
  res.once("finish", release);
  res.once("close", release);
  next();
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
