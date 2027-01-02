import { mlsOriginAllowed, nativeMls } from "./mlsPlatform.js";
import { openMlsQueue } from "./mlsQueue.js";
import { rememberIdentity } from "../mls/identity.js";
import { vault } from "./deviceVault.js";

const maxOffline = 24 * 60 * 60 * 1000;
const validity = 5 * 60 * 1000;
async function tokenId(token) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest)).join("-");
}

export function startSession({ owner, locked, currentToken, parse, apiRead, setDirectory, setCounts,
  createRuntime, path, storage, setLabels, provision }) {
  if (!mlsOriginAllowed()) { setDirectory({unavailable:true}); return; }
  let directory, key, stopped = false, suspended = false, revision = 0, timer, verifiedAt = 0;
  let expiry, inFlight, failures = 0, vaultRetries = 0;
  function scheduleRecovery(retryAfter = 0) {
    if (stopped || suspended || (nativeMls && document.hidden)) return;
    clearTimeout(timer);
    const delay = Math.max(retryAfter, Math.min(30000, 1000 * 2 ** Math.min(failures++,5)));
    timer = setTimeout(() => {
      if (nativeMls && !navigator.onLine) scheduleRecovery();
      else void check();
    },delay);
  }
  function boundAccess() {
    clearTimeout(expiry);
    const age = Date.now() - verifiedAt;
    if (age < 0 || age >= maxOffline) { end(false); return false; }
    expiry = setTimeout(() => end(false), maxOffline - age);
    return true;
  }
  const prefix = (import.meta.env.MODE === "mls-stage" ? "whisper-matrix-stage-1:" : "whisper-mls-v1:") + storage + ":" + owner;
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
    setLabels?.({});
  };
  const logout = () => { stopped = true; end(); };
  const invalidate = () => { end(); setDirectory({unavailable:true}); };
  function activate(raw, authorized) {
    const next = parse(raw, owner);
    next.rows = next.rows.filter(row => !locked.has(row.name) && !locked.has(row.source));
    const signature = JSON.stringify(next);
    if (signature !== key) {
      const previousDevices = new Map(directory?.session === next.session ?
        directory?.rows.map(row => [row.name,row.roster.device]) : []);
      const retained = new Set(next.rows.filter(row => previousDevices.get(row.name) === row.roster.device).map(row=>row.name));
      const keep = previous => Object.fromEntries(Object.entries(previous).filter(([id])=>retained.has(id)));
      directory?.runtime.end(false);
      setCounts(keep);
      setLabels?.(keep);
      key = signature;
      next.access = access;
      next.events = new EventTarget();
      next.checkIdentity = (entry,pins) => access(store => {
        if (stopped || directory !== next) throw new Error("Inactive directory");
        return rememberIdentity(store,entry,pins);
      });
      // Keep a successful Add action across directory replacements and restarts.
      // Only local UI actions may create these records, never a roster update.
      next.invites = (room, direct, peer, action) => access(async store => {
        const id = [":invite",next.session,room,direct,peer].join(":");
        if (action === "forget") return store.finish(id);
        if (stopped || directory?.session !== next.session) return false;
        if (action === "remember") {
          await store.save({id,time:Date.now()});
          return true;
        }
        const record = await store.read(id);
        if (!record) return false;
        const age = Date.now() - record.time;
        if (age >= 0 && age < 7 * maxOffline) return true;
        await store.finish(id);
        return false;
      });
      next.runtime = createRuntime(next, (room, count, label) => {
        if (directory !== next) return;
        if (label !== undefined) setLabels?.(previous => Object.hasOwn(previous,room) &&
          previous[room]?.hiddenFromHome === label?.hiddenFromHome && previous[room]?.text === label?.text &&
          previous[room]?.userId === label?.userId && previous[room]?.seq === label?.seq &&
          previous[room]?.pendingState === label?.pendingState &&
          previous[room]?.readBy?.length === label?.readBy?.length &&
          previous[room]?.deliveredTo?.length === label?.deliveredTo?.length &&
          previous[room]?.timestamp === label?.timestamp ? previous : {...previous,[room]:label});
        else setCounts(previous => previous[room] === count ? previous : {...previous, [room]:count});
      }, () => { if (directory === next) invalidate(); });
      directory = next;
      setDirectory(next);
    }
    directory.refresh = check;
    directory.changed = () => {
      const pending = inFlight;
      if (!pending || pending.attempt !== revision) return check();
      pending.followUp ??= pending.promise.then(() => {
        if (!stopped && pending.attempt === revision) return check();
      });
      return pending.followUp;
    };
    const recovering = directory.authorized === false && authorized;
    directory.authorized = authorized;
    if (authorized) directory.runtime.resume().catch(() => {});
    else directory.runtime.resumeOffline?.();
    if (authorized && Array.isArray(raw.pendingSetup)) {
      for (const name of raw.pendingSetup) directory.runtime.room(name)?.setup?.();
    }
    if (recovering) directory.events.dispatchEvent(new Event("authorized"));
  }
  function offline(retryAfter = 0) {
    if (suspended || stopped) return;
    revision++;
    clearTimeout(timer);
    if (directory) boundAccess();
    if (directory?.authorized) {
      directory.authorized = false;
      directory.runtime.pause();
      directory.events.dispatchEvent(new Event("pause"));
    }
    if (nativeMls || navigator.onLine) scheduleRecovery(retryAfter);
  }
  const lostNetwork = () => offline();
  function check() {
    if (stopped || suspended || (nativeMls && document.hidden)) return;
    if (inFlight?.attempt === revision) return inFlight.promise;
    const task = {attempt:++revision};
    const promise = refresh(task.attempt).catch(() => {
      if (task.attempt === revision && !stopped) offline();
    });
    task.promise = promise;
    inFlight = task;
    const release = () => { if (inFlight === task) inFlight = null; };
    promise.then(release,release);
    return promise;
  }
  async function refresh(attempt) {
    if (stopped || suspended || (nativeMls && document.hidden)) return;
    if (directory && !boundAccess()) { scheduleRecovery(); return; }
    clearTimeout(timer);
    if (nativeMls) {
      const status = await vault.ready().catch(() => null);
      if (stopped || attempt !== revision) return;
      if (!status?.available) {
        suspend();
        if (!document.hidden && vaultRetries < 4)
          timer = setTimeout(resume, 250 * 2 ** vaultRetries++);
        return;
      }
      vaultRetries = 0;
      if (directory && !directory.authorized) directory.runtime.resumeOffline?.();
    }
    const token = currentToken.current;
    const valid = () => !stopped && revision === attempt;
    const remote = navigator.onLine ? apiRead(path, token, attempt).then(data => ({data}), error => ({error})) : null;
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
      failures = 0;
      try { activate(result.data, true); }
      catch { invalidate(); return; }
      if (provision) void provision(result.data,access,token).catch(()=> {
        if (valid()) scheduleRecovery();
      });
      verifiedAt = Date.now();
      boundAccess();
      timer = setTimeout(check, validity);
      const latest = await tokenId(currentToken.current);
      if (!valid()) return;
      void access(store => store.save({ id:"directory", digest:latest, time:verifiedAt, data:result.data }))
        .catch(() => console.warn("Offline directory unavailable."));
      return directory;
    } else if (result?.error?.status === 401 || result?.error?.status === 403 || result?.error?.status === 404) {
      invalidate();
    } else {
      offline(result?.error?.retryAfterMs || 0);
      if (directory && Date.now() - verifiedAt >= maxOffline) end(false);
      if (!directory) setDirectory({unavailable:true});
    }
  }
  const suspend = () => {
    clearTimeout(timer);
    if (suspended || stopped) return;
    suspended = true;
    setLabels?.({});
    revision++;
    if (directory) {
      directory.authorized = false;
      directory.runtime.pause();
      directory.events.dispatchEvent(new Event("suspend"));
    }
  };
  const resume = () => {
    if (stopped || document.hidden || (!suspended && directory?.authorized)) return;
    suspended = false;
    void check();
  };
  const visibility = () => {
    if (nativeMls) {
      if (document.hidden) suspend();
      else resume();
    } else if (!document.hidden) void check();
  };
  const focus = () => {
    if (!document.hidden && navigator.onLine && (suspended || !directory?.authorized)) visibility();
  };
  setDirectory(null);
  if (nativeMls) {
    window.addEventListener("whisper:mls-pause", suspend);
    window.addEventListener("whisper:mls-resume", resume);
  }
  window.addEventListener("online", check);
  window.addEventListener("offline", lostNetwork);
  window.addEventListener("focus", focus);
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
    window.removeEventListener("offline", lostNetwork);
    window.removeEventListener("focus", focus);
    window.removeEventListener("whisper:session-ended", logout);
    document.removeEventListener("visibilitychange", visibility);
  };
}
