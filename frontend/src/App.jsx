import { useState, useEffect, useCallback } from "react";
import Chat from "./components/Chat";
import LoginForm from "./components/LoginForm";
import { notify, Toaster } from "./lib/notify";
import useViewportHeight from "./lib/useViewportHeight";
import { apiFetch } from "./lib/api";
import { firebaseAuth } from "./lib/firebaseAuth";
import { onIdTokenChanged, signOut } from "firebase/auth";
import { removePushNotifications } from "./lib/pushNotifications";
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
  const [updateBusy, setUpdateBusy] = useState(false);
  const [updateProgress, setUpdateProgress] = useState(null);
  const handleLogout = useCallback(() => {
    const token = session?.token;
    if (session?.user?.username) localStorage.setItem("whisperRememberedUser", JSON.stringify({ username: session.user.username, displayName: session.user.displayName || session.user.username }));
    localStorage.removeItem("whisperSession");
    localStorage.removeItem("whisperProfiles"); // cached avatars/rooms belong to the signed-out user
    localStorage.removeItem("whisperRooms");
    setSession(null);
    signOut(firebaseAuth).catch(() => {});
    // Revoke on the server too. The local logout must still work offline.
    if (token) removePushNotifications(token).catch((error) => console.error("Push logout cleanup failed:", error)).finally(() => apiFetch("/api/users/logout", { method: "POST", token }).catch(() => {}));
  }, [session?.token, session?.user]);

  const handleLogin = (data) => {
    if (data?.user?.username) localStorage.setItem("whisperRememberedUser", JSON.stringify({ username: data.user.username, displayName: data.user.displayName || data.user.username }));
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
      if (!firebaseUser) return;
      try {
        const token = await firebaseUser.getIdToken();
        const data = await apiFetch("/api/users/me", { token });
        if (!cancelled && data?.user) {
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
    document.documentElement.classList.toggle("dark", isDarkTheme);

    localStorage.setItem("whisperTheme", isDarkTheme ? "dark" : "light");

    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute("content", isDarkTheme ? "#25272d" : "#f7f8fc");
  }, [isDarkTheme]);

  // Keep Android system theme changes in sync while Whisper is open. A manual
  // in-app toggle still works, and the next system theme change takes over.
  useEffect(() => {
    const media = window.matchMedia?.("(prefers-color-scheme: dark)");
    if (!media) return undefined;
    const syncSystemTheme = (event) => setIsDarkTheme(event.matches);
    media.addEventListener?.("change", syncSystemTheme);
    return () => media.removeEventListener?.("change", syncSystemTheme);
  }, []);

  // Any request (or the socket) can report an expired/invalid session – sign out once, with a clear message.
  useEffect(() => {
    const onUnauthorized = () => {
      if (!localStorage.getItem("whisperSession")) return;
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
        notify.info("Allow Whisper to install unknown apps, then tap Download & install again.", {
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

  const screen = isSignedIn ? (
    <Chat
      user={session.user}
      token={session.token}
      onProfileChange={(user) => {
        const next = { ...session, user };
        localStorage.setItem("whisperSession", JSON.stringify(next));
        setSession(next);
      }}
      isDarkTheme={isDarkTheme}
      toggleTheme={toggleTheme}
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
    <>
      {screen}
      {androidUpdate && (
        <div className="fixed inset-0 z-[70] grid place-items-center bg-ink-950/45 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="update-title">
          <section className="w-full max-w-sm overflow-hidden rounded-3xl border border-white/15 bg-white shadow-2xl dark:bg-coal-raised">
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
    </>
  );
}

export default App;
