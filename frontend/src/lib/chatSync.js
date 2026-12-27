const MAX_PAGES = 8;

export function createChatSync({ storage, request, scope, commit, publish, fallback, online, visibleCursor, reconcile, pollMs = 120000 }) {
  let stopped = false;
  let running = false;
  let requested = false;
  let controller;
  let wakeTimer;
  let failures = 0;
  let unsupported = false;
  let ready = false;
  let retryAt = 0;
  let shownCursor;

  function wake(delay = 180) {
    if (stopped || unsupported || !online()) return;
    requested = true;
    if (running || wakeTimer != null) return;
    wakeTimer = setTimeout(() => {
      wakeTimer = undefined;
      void drain();
    }, Math.max(delay, retryAt - Date.now()));
  }

  async function drain() {
    if (running || stopped || !online()) return;
    running = true;
    controller = new AbortController();
    const { signal } = controller;
    let nextDelay = 0;
    try {
      const store = await storage();
      if (!store) throw new Error("Chat storage is unavailable.");
      for (let index = 0; index < MAX_PAGES && !signal.aborted && online(); index++) {
        requested = false;
        const state = await store.chatSyncState();
        const checkpoint = state.cursor;
        if (shownCursor === undefined) shownCursor = visibleCursor?.();
        if (shownCursor !== undefined && shownCursor !== checkpoint) await reconcile(store, signal);
        shownCursor = checkpoint;
        let page;
        try {
          page = await request({ ...scope(state), cursor: checkpoint }, signal);
        } catch (error) {
          if (error.status !== 409) throw error;
          page = await request({ ...scope(state), cursor: null }, signal);
        }
        if (signal.aborted) return;
        if (!page?.cursor || !Array.isArray(page.rooms)) throw new Error("Invalid synchronization response.");
        const unchanged = page.cursor === checkpoint;
        if (unchanged ? (await store.chatSyncState()).cursor === checkpoint : await commit(store, state, page, signal)) {
          if (signal.aborted) return;
          const firstPage = !ready;
          shownCursor = page.cursor;
          ready = true;
          failures = 0;
          retryAt = 0;
          if (!unchanged || firstPage || page.head) publish(page);
        } else {
          requested = true;
        }
        if (page.more) requested = true;
        if (!requested) break;
      }
    } catch (error) {
      if (signal.aborted || error.status === 401) return;
      if (error.status === 404 || error.status === 501) unsupported = true;
      if (unsupported || !ready) fallback();
      if (!unsupported) {
        requested = true;
        nextDelay = Math.max(error.retryAfterMs || 0, Math.min(30000, 1000 * 2 ** Math.min(failures++, 5)));
        retryAt = Date.now() + nextDelay;
      }
    } finally {
      running = false;
      controller = undefined;
      if (requested) wake(nextDelay);
    }
  }

  const poll = setInterval(() => wake(0), pollMs);
  return {
    wake,
    reconnect() {
      retryAt = 0;
      clearTimeout(wakeTimer);
      wakeTimer = undefined;
      wake(0);
    },
    get ready() { return ready && !unsupported; },
    stop() {
      stopped = true;
      clearInterval(poll);
      clearTimeout(wakeTimer);
      controller?.abort();
    },
  };
}
