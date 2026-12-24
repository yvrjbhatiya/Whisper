import { useState, useEffect, useCallback, useRef } from "react";
import { Capacitor, SystemBars, SystemBarsStyle } from "@capacitor/core";
import Chat from "./components/Chat";
import LoginForm from "./components/LoginForm";
import LoadingScreen from "./components/LoadingScreen";
import ConfirmationProvider from "./utility/ConfirmationProvider";
import { notify, Toaster, isRetryable } from "./lib/notify";
import useViewportHeight from "./lib/useViewportHeight";
import { apiFetch } from "./lib/api";
import { firebaseAuth } from "./lib/firebaseAuth";
import { onIdTokenChanged, signOut } from "firebase/auth";
import { removePushNotifications } from "./lib/pushNotifications";
import { currentSessionToken, isFirebaseToken } from "./lib/sessionToken";
import {
  addUpdateProgressListener,
  checkForAndroidUpdate,
  downloadAndInstallAndroidUpdate,
} from "./lib/appUpdater";

function initialTheme() {
  const saved = localStorage.getItem("whisperTheme");
  if (saved === "dark" || saved === "light") return saved === "dark";
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches || false;
}

function App() {
  useViewportHeight();
  useEffect(() => {
    try { localStorage.removeItem("whisperRememberedUser"); } catch { /* Storage may be unavailable. */ }
  }, []);
  const [isDarkTheme, setIsDarkTheme] = useState(initialTheme);
  const [session, setSession] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem("whisperSession"));
      return saved?.token && saved?.user?.username ? saved : null;
    } catch {
      return null;
    }
  });
  const [androidUpdate, setAndroidUpdate] = useState(null);
  const [restoringSession, setRestoringSession] = useState(() => isFirebaseToken(session?.token));
  const authEpoch = useRef(0);
  const [updateBusy, setUpdateBusy] = useState(false);
  const [updateProgress, setUpdateProgress] = useState(null);
  const handleLogout = useCallback(() => {
    authEpoch.current++;
    const logoutEpoch = authEpoch.current;
    const token = session?.token;
    const firebaseUser = firebaseAuth.currentUser;
    localStorage.removeItem("whisperSession");
    localStorage.removeItem("whisperProfiles"); // cached avatars/rooms belong to the signed-out user
    localStorage.removeItem("whisperRooms");
    setSession(null);
    // Revoke on the server too. The local logout must still work offline.
    const finishLogout = () => { if (authEpoch.current === logoutEpoch && firebaseAuth.currentUser === firebaseUser) signOut(firebaseAuth).catch(() => {}); };
    if (token) removePushNotifications(token).catch((error) => console.error("Push logout cleanup failed:", error)).finally(() => apiFetch("/api/users/logout", { method: "POST", token }).catch(() => {})).finally(finishLogout);
    else finishLogout();
  }, [session?.token]);

  const handleLogin = (data) => {
    authEpoch.current++;
    localStorage.setItem("whisperSession", JSON.stringify(data));
    setSession(data);
  };

  const toggleTheme = () => {
    setIsDarkTheme((prev) => !prev);
  };

  // Firebase renews ID tokens in the background. Keep the token supplied to
  // Whisper's API in sync, and restore a Firebase session after an app restart.
  useEffect(() => {
    let cancelled = false;
    const unsubscribe = onIdTokenChanged(firebaseAuth, async (firebaseUser) => {
      if (!firebaseUser || !localStorage.getItem("whisperSession")) return;
      const epoch = authEpoch.current;
      try {
        const token = await firebaseUser.getIdToken();
        let data = await apiFetch("/api/users/me", { token });
        if (firebaseUser.emailVerified && firebaseUser.email && data?.user?.email?.toLowerCase() !== firebaseUser.email.toLowerCase()) {
          try { data = await apiFetch("/api/users/me/sync-email", { method: "POST", token }); }
          catch (error) { if (!isRetryable(error) && error.status !== 401) notify.fail(error, "Couldn't sync your email. Try again in Account."); }
        }
        if (!cancelled && epoch === authEpoch.current && firebaseAuth.currentUser === firebaseUser && data?.user) {
          const next = { token, user: data.user };
          localStorage.setItem("whisperSession", JSON.stringify(next));
          setSession(next);
        }
      } catch {
        // The backend may still be deploying; leave the existing session alone.
      }
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    const onToken = (event) => {
      const { token, previousToken } = event.detail || {};
      if (!token) return;
      try {
        const saved = JSON.parse(localStorage.getItem("whisperSession"));
        if (!saved || saved.token !== previousToken) return;
        const next = { ...saved, token };
        localStorage.setItem("whisperSession", JSON.stringify(next));
        setSession((current) => current?.token === previousToken ? { ...current, token } : current);
      } catch { /* Leave the current session unchanged if storage is unavailable. */ }
    };
    window.addEventListener("whisper:token-refreshed", onToken);
    return () => window.removeEventListener("whisper:token-refreshed", onToken);
  }, []);

  useEffect(() => {
    if (!restoringSession) return undefined;
    let active = true;
    const savedToken = session?.token;
    const timer = setTimeout(() => { if (active) setRestoringSession(false); }, 8000);
    currentSessionToken(savedToken).catch(() => { /* A connection failure must not discard the saved login. */ }).finally(() => { if (active) setRestoringSession(false); });
    return () => { active = false; clearTimeout(timer); };
  }, [restoringSession, session?.token]);
  useEffect(() => {
    document.documentElement.classList.toggle("dark", isDarkTheme);

    localStorage.setItem("whisperTheme", isDarkTheme ? "dark" : "light");

    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute("content", isDarkTheme ? "#141416" : "#f7f8fc");

    if (Capacitor.getPlatform() === "android") {
      SystemBars.setStyle({ style: isDarkTheme ? SystemBarsStyle.Dark : SystemBarsStyle.Light })
        .catch((error) => console.error("Couldn't update Android system bar style:", error));
    }
  }, [isDarkTheme]);

  // Any request (or the socket) can report an expired/invalid session – sign out once, with a clear message.
  useEffect(() => {
    const onUnauthorized = (event) => {
      let saved;
      try { saved = JSON.parse(localStorage.getItem("whisperSession")); } catch { return; }
      if (!saved || ![event.detail?.token, event.detail?.previousToken].includes(saved.token)) return;
      handleLogout();
      notify.warning("Your session expired. Please sign in again.", { toastId: "session-expired" });
    };
    window.addEventListener("whisper:unauthorized", onUnauthorized);
    return () => window.removeEventListener("whisper:unauthorized", onUnauthorized);
  }, [handleLogout]);

  // Safety net: a rejected promise nobody handled should still tell the user something went wrong.
  useEffect(() => {
    const onRejection = (event) => {
      const reason = event.reason;
      if (reason?.name === "AbortError") return;
      console.error("Unhandled rejection:", reason);
      notify.fail(reason, "Something unexpected happened. Please try again.", {
        toastId: "unhandled-error",
      });
    };
    window.addEventListener("unhandledrejection", onRejection);
    return () => window.removeEventListener("unhandledrejection", onRejection);
  }, []);

  const isSignedIn = Boolean(session?.token && session?.user?.username);

  // Checks on signed-in launch. The server compares this build's version code
  // and only returns an update when it has a newer, fully configured APK.
  useEffect(() => {
    if (!isSignedIn) return undefined;
    let cancelled = false;
    checkForAndroidUpdate()
      .then((update) => {
        if (!cancelled && update) setAndroidUpdate(update);
      })
      .catch(() => {}); // An update check must never block the chat app.
    return () => {
      cancelled = true;
    };
  }, [isSignedIn]);

  const installAndroidUpdate = async () => {
    if (!androidUpdate || updateBusy) return;
    setUpdateBusy(true);
    setUpdateProgress({ downloaded: 0, total: 0 });
    let listener;

    try {
      listener = await addUpdateProgressListener((progress) => setUpdateProgress(progress));
      const result = await downloadAndInstallAndroidUpdate(androidUpdate);
      if (result?.needsInstallPermission) {
        notify.info("Allow app installs, then tap Download & install again.", {
          title: "Permission needed",
        });
      }
    } catch (error) {
      notify.fail(error, "Couldn't download the update. Please try again.", {
        title: "Update failed",
      });
    } finally {
      await listener?.remove?.();
      setUpdateBusy(false);
      setUpdateProgress(null);
    }
  };

  const handleProfileChange = useCallback((user) => {
    setSession((previous) => {
      if (!previous) return previous;
      const next = { ...previous, user };
      localStorage.setItem("whisperSession", JSON.stringify(next));
      return next;
    });
  }, []);

  const screen = restoringSession ? <LoadingScreen /> : isSignedIn ? (
    <Chat
      user={session.user}
      token={session.token}
      onProfileChange={handleProfileChange}
      isDarkTheme={isDarkTheme}
      toggleTheme={toggleTheme}
      onCheckUpdate={async () => {
        const update = await checkForAndroidUpdate();
        if (update) setAndroidUpdate(update);
        return update;
      }}
      onLogout={handleLogout}
    />
  ) : (
    <LoginForm
      onLogin={handleLogin}
      isDarkTheme={isDarkTheme}
      toggleTheme={toggleTheme}
    />
  );

  return (
    <ConfirmationProvider>
      {screen}
      {androidUpdate && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-ink-950/45 dialog-inset backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="update-title">
          <section className="max-h-full w-full max-w-sm overflow-y-auto rounded-3xl border border-white/15 bg-white shadow-2xl dark:bg-coal-raised">
            <div className="h-2 bg-gradient-to-r from-iris-500 via-sky-400 to-emerald-400" />
            <div className="p-6">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="text-xs font-bold uppercase tracking-[0.14em] text-iris-600 dark:text-iris-300">Whisper update</p>
                  <h2 id="update-title" className="mt-1 font-display text-2xl font-extrabold">Update available</h2>
                </div>
                {!updateBusy && (
                  <button type="button" onClick={() => setAndroidUpdate(null)} aria-label="Dismiss update" className="rounded-xl px-2 py-1 text-sm font-semibold text-ink-500 transition hover:bg-fog-100 dark:text-neutral-300 dark:hover:bg-white/10">
                    Later
                  </button>
                )}
              </div>
              <p className="mt-3 text-sm leading-6 text-ink-600 dark:text-neutral-300">
                {androidUpdate.versionName ? `Version ${androidUpdate.versionName} is ready. ` : "A newer version is ready. "}
                {androidUpdate.notes}
              </p>
              {updateBusy && (
                <div className="mt-5">
                  <div className="h-2 overflow-hidden rounded-full bg-fog-200 dark:bg-white/10">
                    <span className="block h-full rounded-full bg-iris-600 transition-all" style={{ width: updateProgress?.total ? `${Math.max(2, Math.round((updateProgress.downloaded / updateProgress.total) * 100))}%` : "18%" }} />
                  </div>
                  <p className="mt-2 text-xs font-medium text-ink-500 dark:text-neutral-400">Downloading and verifying update…</p>
                </div>
              )}
              <button type="button" onClick={installAndroidUpdate} disabled={updateBusy} className="mt-6 w-full rounded-xl bg-iris-600 px-4 py-3 text-sm font-bold text-white shadow-lg shadow-iris-600/25 transition hover:bg-iris-500 active:scale-[0.98] disabled:cursor-wait disabled:opacity-70">
                {updateBusy ? "Downloading…" : "Download & install"}
              </button>
              <p className="mt-3 text-center text-[11px] leading-4 text-ink-500 dark:text-neutral-400">Android will ask you to confirm the install.</p>
            </div>
          </section>
        </div>
      )}
      <Toaster />
    </ConfirmationProvider>
  );
}

export default App;
