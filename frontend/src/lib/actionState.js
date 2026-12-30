export function createActions(limit = Infinity) {
  const listeners = new Set();
  const waiting = [];
  let active = 0;
  let pending = new Map();
  function publish(key, entry) {
    pending = new Map(pending);
    if (entry) pending.set(key, entry);
    else pending.delete(key);
    listeners.forEach(listener => listener());
  }
  function run(key, task, value = true) {
    const current = pending.get(key);
    if (current) return current.promise;
    const promise = Promise.resolve().then(async () => {
      if (active >= limit) await new Promise(resolve => waiting.push(resolve));
      else active++;
      try { return await task(); }
      finally {
        if (waiting.length) waiting.shift()();
        else active--;
        if (pending.get(key)?.promise === promise) publish(key, null);
      }
    });
    publish(key, { promise, value });
    return promise;
  }
  function latest(key, value, save, fail) {
    const current = pending.get(key);
    if (current) {
      publish(key, { ...current, value });
      return current.promise;
    }
    return run(key, async () => {
      while (pending.has(key)) {
        const next = pending.get(key);
        const desired = next.value;
        try {
          await save(desired);
        } catch (error) {
          if (pending.get(key).value === desired) fail(error);
        }
        if (pending.get(key).value === desired) {
          publish(key, null);
          return;
        }
      }
    }, value);
  }
  return {
    run, latest,
    snapshot: () => pending,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

const versioned = ["username", "displayName", "bio", "avatar", "privacySettings", "notificationSettings", "blockedUsers"];

export function mergeAccount(previous, incoming, fields) {
  if (!previous || String(previous.id) !== String(incoming?.id)) return previous;
  const next = { ...previous };
  const revision = incoming.profileRevision;
  const stale = (revision ?? 0) < (previous.profileRevision ?? 0);
  const keys = fields ? Object.keys(fields) : Object.keys(incoming);
  if (fields && revision != null && !stale && keys.some(key => versioned.includes(key))) {
    keys.push(...versioned, "profileRevision");
  }
  for (const key of keys) {
    if (!Object.hasOwn(incoming, key)) continue;
    if (stale && (versioned.includes(key) || key === "profileRevision")) continue;
    let value = incoming[key];
    if (revision == null && fields && typeof fields[key] === "object" && fields[key]) {
      value = { ...previous[key] };
      for (const sub of Object.keys(fields[key])) value[sub] = incoming[key][sub];
    }
    if (value !== previous[key] && (typeof value !== "object" ||
        JSON.stringify(value) !== JSON.stringify(previous[key]))) next[key] = value;
  }
  return Object.keys(next).some(k => next[k] !== previous[k]) ? next : previous;
}
