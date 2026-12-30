import { mlsOriginAllowed, nativeStage } from "./mlsPlatform.js";
import { openMlsQueue } from "./mlsQueue.js";
import { vault } from "./deviceVault.js";

const maxOffline = 24 * 60 * 60 * 1000;
const validity = 5 * 60 * 1000;
async function tokenId(token) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest)).join("-");
}

export function startSession({ owner, locked, currentToken, parse, apiRead, setDirectory, setCounts,
  createRuntime, path, storage }) {
  if (!mlsOriginAllowed()) return;
  let directory, key, stopped = false, suspended = false, revision = 0, timer, verifiedAt = 0;
  let expiry;
  function boundAccess() {
    clearTimeout(expiry);
    const age = Date.now() - verifiedAt;
    if (age < 0 || age >= maxOffline) { end(false); return false; }
    expiry = setTimeout(() => end(false), maxOffline - age);
    return true;
  }
  const prefix = "whisper-matrix-stage-1:" + storage + ":" + owner;
  const access = task => navigator.locks.request(prefix, async () => {
    const db = await openMlsQueue(prefix, "directory");
    try { return await task(db); }
    finally { db.close(); }
  });
  const end = (revoke = true) => {
    ++revision;
    clearTimeout(timer);
    clearTimeout(expiry);
    const prior = directory;
    directory = null;
    key = null;
    prior?.runtime.end();
    if (revoke) void access(store => store.finish("directory"))
      .catch(() => console.warn("Local directory cleanup could not be confirmed."));
    setDirectory(null);
    setCounts({});
  };
  const logout = () => { stopped = true; end(); };
  const invalidate = () => { end(); setDirectory({unavailable:true}); };
  function activate(raw, authorized) {
    const next = parse(raw, owner);
    next.rows = next.rows.filter(row => !locked.has(row.name));
    const signature = JSON.stringify(next);
    if (signature !== key) {
      directory?.runtime.end(false);
      setCounts({});
      key = signature;
      next.events = new EventTarget();
      next.runtime = createRuntime(next, (room, count) => {
        if (directory === next) setCounts(previous => previous[room] === count ? previous : {...previous, [room]:count});
      }, () => { if (directory === next) invalidate(); });
      directory = next;
      setDirectory(next);
    }
    directory.authorized = authorized;
    if (authorized) directory.runtime.resume().catch(() => {});
  }
  function offline() {
    if (suspended || stopped) return;
    revision++;
    clearTimeout(timer);
    if (directory && !boundAccess()) return;
    if (directory?.authorized) {
      directory.authorized = false;
      directory.runtime.pause();
      directory.events.dispatchEvent(new Event("pause"));
    }

  }
  async function check() {
    if (stopped || suspended || (nativeStage && document.hidden)) return;
    if (directory) boundAccess();
    const attempt = ++revision;
    clearTimeout(timer);
    if (nativeStage) {
      const status = await vault.ready().catch(() => null);
      if (stopped || attempt !== revision) return;
      if (!status?.available) { suspend(); return; }
    }
    const token = currentToken.current;
    const valid = () => !stopped && revision === attempt;
    const remote = navigator.onLine ? apiRead(path, token).then(data => ({data}), error => ({error})) : null;
    const digest = await tokenId(token);
    if (!directory) {
      const [cached] = await access(store => store.load()).catch(() => []);
      if (!valid()) return;
      if (cached?.digest === digest && Date.now() >= cached.time && Date.now() - cached.time < maxOffline) {
        verifiedAt = cached.time;
        if (!boundAccess()) return;
        try { activate(cached.data, false); }
        catch { invalidate(); return; }
      }
    }
    const result = await remote;
    if (!valid()) return;
    if (result?.data) {
      try { activate(result.data, true); }
      catch { invalidate(); return; }
      verifiedAt = Date.now();
      boundAccess();
      timer = setTimeout(check, validity);
      const latest = await tokenId(currentToken.current);
      if (!valid()) return;
      void access(store => store.save({ id:"directory", digest:latest, time:verifiedAt, data:result.data }))
        .catch(() => console.warn("Offline directory unavailable."));
    } else if (result?.error?.status === 401 || result?.error?.status === 403 || result?.error?.status === 404) {
      invalidate();
    } else {
      offline();
      if (directory && Date.now() - verifiedAt >= maxOffline) end(false);
      if (!directory) setDirectory({unavailable:true});
      if (navigator.onLine) {
        clearTimeout(timer);
        timer = setTimeout(check, 30000);
      }
    }
  }
  const suspend = () => {
    if (suspended || stopped) return;
    suspended = true;
    clearTimeout(timer);
    revision++;
    if (directory) {
      directory.authorized = false;
      directory.runtime.pause();
      directory.events.dispatchEvent(new Event("suspend"));
    }
  };
  const resume = async () => {
    if (stopped || !suspended || document.hidden) return;
    suspended = false;
    await check();
    if (!suspended && !stopped) {
      if (directory && !directory.authorized) directory.runtime.resumeOffline?.();
      directory?.events.dispatchEvent(new Event("pause"));
    }
  };
  const visibility = () => {
    if (nativeStage) {
      if (document.hidden) suspend();
      else void resume();
    } else if (!document.hidden && (!directory?.authorized || Date.now() - verifiedAt > validity)) void check();
  };
  setDirectory(null);
  if (nativeStage) {
    window.addEventListener("whisper:mls-pause", suspend);
    window.addEventListener("whisper:mls-resume", resume);
  }
  window.addEventListener("online", check);
  window.addEventListener("offline", offline);
  window.addEventListener("whisper:session-ended", logout);
  document.addEventListener("visibilitychange", visibility);
  void check();
  return () => {
    stopped = true;
    revision++;
    clearTimeout(timer);
    clearTimeout(expiry);
    directory?.runtime.end(false);
    window.removeEventListener("whisper:mls-pause", suspend);
    window.removeEventListener("whisper:mls-resume", resume);
    window.removeEventListener("online", check);
    window.removeEventListener("offline", offline);
    window.removeEventListener("whisper:session-ended", logout);
    document.removeEventListener("visibilitychange", visibility);
  };
}
