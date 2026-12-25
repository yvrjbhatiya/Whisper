import { lazy, Suspense, useState, useEffect, useCallback, useRef } from "react";
import { Capacitor, SystemBars, SystemBarsStyle, registerPlugin } from "@capacitor/core";
import { FiArrowDown, FiDownload } from "react-icons/fi";
import logo from "./images/logo.svg";
import LoadingScreen from "./components/LoadingScreen";
import ConfirmationProvider from "./utility/ConfirmationProvider";
import { notify, Toaster, isRetryable } from "./lib/notify";
import useViewportHeight from "./lib/useViewportHeight";
import { apiFetch } from "./lib/api";
import { firebaseAuth } from "./lib/firebaseAuth";
import { onIdTokenChanged, signOut } from "firebase/auth";
import { removePushNotifications, requestPushPermission } from "./lib/pushNotifications";
import { isFirebaseToken } from "./lib/sessionToken";
import { clearCachedHistory } from "./lib/historyCache";
import {
  addUpdateProgressListener,
  checkForAndroidUpdate,
  downloadAndInstallAndroidUpdate,
} from "./lib/appUpdater";

const loadChat = () => import("./components/Chat");
const Chat = lazy(loadChat);
const LoginForm = lazy(() => import("./components/LoginForm"));
const systemFontScalePlugin = registerPlugin("SystemFontScale");

function initialThemeMode() {
  const saved = localStorage.getItem("whisperThemeMode");
  return saved === "dark" || saved === "light" ? saved : "system";
}

function systemIsDark() {
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches || false;
}

function initialFontSizeMode() {
  try {
    const saved = localStorage.getItem("whisperFontSize");
    return ["system", "small", "medium", "large"].includes(saved) ? saved : "system";
  } catch {
    return "system";
  }
}

const fontSizeRoots = { small: 14, medium: 17, large: 19 };

function App() {
  useViewportHeight();
  useEffect(() => {
    try { localStorage.removeItem("whisperRememberedUser"); } catch { /* Storage may be unavailable. */ }
    requestPushPermission().catch((error) => console.error("Notification permission unavailable:", error));
  }, []);
  const [themeMode, setThemeMode] = useState(initialThemeMode);
  const [fontSizeMode, setFontSizeMode] = useState(initialFontSizeMode);
  const [systemFontScale, setSystemFontScale] = useState(1);
  const [isDarkTheme, setIsDarkTheme] = useState(() => {
    const mode = initialThemeMode();
    return mode === "dark" ? true : mode === "light" ? false : systemIsDark();
  });
  const [session, setSession] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem("whisperSession"));
      return saved?.token && saved?.user?.username ? saved : null;
    } catch {
      return null;
    }
  });
  useEffect(() => {
    if (session?.token) loadChat().catch(() => { /* Suspense will retry if the chunk is unavailable. */ });
  }, [session?.token]);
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
    clearCachedHistory(session?.user?.id);
    localStorage.removeItem("whisperSession");
    localStorage.removeItem("whisperProfiles"); // cached avatars/rooms belong to the signed-out user
    localStorage.removeItem("whisperRooms");
    setSession(null);
    // Revoke on the server too. The local logout must still work offline.
    const finishLogout = () => { if (authEpoch.current === logoutEpoch && firebaseAuth.currentUser === firebaseUser) signOut(firebaseAuth).catch(() => {}); };
    if (token) removePushNotifications(token).catch((error) => console.error("Push logout cleanup failed:", error)).finally(() => apiFetch("/api/users/logout", { method: "POST", token }).catch(() => {})).finally(finishLogout);
    else finishLogout();
  }, [session?.token, session?.user?.id]);

  const handleLogin = (data) => {
    authEpoch.current++;
    localStorage.setItem("whisperSession", JSON.stringify(data));
    setSession(data);
  };

  const toggleTheme = () => setThemeMode(isDarkTheme ? "light" : "dark");

  useEffect(() => {
    let active = true;
    const readAndroidFontScale = async () => {
      if (Capacitor.getPlatform() !== "android") return;
      try {
        const { scale } = await systemFontScalePlugin.getScale();
        if (active && Number.isFinite(scale) && scale > 0) setSystemFontScale(scale);
      } catch (error) {
        console.warn("Could not read Android font scale; using browser default.", error);
      }
    };
    readAndroidFontScale();
    // Android may recreate the activity when the system font setting changes.
    // Re-read on resume as a fallback for devices that keep it alive.
    document.addEventListener("visibilitychange", readAndroidFontScale);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", readAndroidFontScale);
    };
  }, []);

  useEffect(() => {
    try { localStorage.setItem("whisperFontSize", fontSizeMode); } catch { /* Storage can be unavailable in private contexts. */ }
    if (fontSizeMode === "system" && Capacitor.getPlatform() !== "android") {
      document.documentElement.style.fontSize = "100%";
    } else {
      const rootSize = fontSizeMode === "system" ? 16 * systemFontScale : fontSizeRoots[fontSizeMode];
      document.documentElement.style.fontSize = `${rootSize || 16}px`;
    }
    return () => { document.documentElement.style.removeProperty("font-size"); };
  }, [fontSizeMode, systemFontScale]);

  useEffect(() => {
    localStorage.setItem("whisperThemeMode", themeMode);
    if (themeMode !== "system") {
      setIsDarkTheme(themeMode === "dark");
      return undefined;
    }
    const query = window.matchMedia?.("(prefers-color-scheme: dark)");
    if (!query) return undefined;
    const syncTheme = () => setIsDarkTheme(query.matches);
    syncTheme();
    query.addEventListener?.("change", syncTheme);
    document.addEventListener("visibilitychange", syncTheme);
    return () => {
      query.removeEventListener?.("change", syncTheme);
      document.removeEventListener("visibilitychange", syncTheme);
    };
  }, [themeMode]);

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
    const timer = setTimeout(() => { if (active) setRestoringSession(false); }, 1200);
    firebaseAuth.authStateReady().catch(() => { /* Keep the saved session if local restoration fails. */ }).finally(() => { if (active) setRestoringSession(false); });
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
      themeMode={themeMode}
      setThemeMode={setThemeMode}
      fontSizeMode={fontSizeMode}
      setFontSizeMode={setFontSizeMode}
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
      <Suspense fallback={<LoadingScreen />}>{screen}</Suspense>
      {androidUpdate && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-ink-950/45 dialog-inset backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="update-title">
          <section className="scroll-thin max-h-full w-full max-w-sm overflow-y-auto rounded-3xl border border-fog-200 bg-white p-5 text-ink-900 shadow-2xl dark:border-white/10 dark:bg-coal-raised dark:text-white sm:p-6">
              <div className="flex items-center gap-4">
                <div className="relative grid h-16 w-16 shrink-0 place-items-center rounded-2xl bg-iris-500/10 dark:bg-white/5">
                  <img src={logo} alt="" className="h-12 w-12" />
                  <span className="absolute -bottom-1 -right-1 grid h-6 w-6 place-items-center rounded-full bg-iris-600 text-ink-950 ring-2 ring-white dark:ring-coal-raised"><FiArrowDown size={14} /></span>
                </div>
                <div className="min-w-0">
                  <h2 id="update-title" className="font-display text-xl font-bold leading-tight tracking-tight">Update available</h2>
                  <p className="mt-1 text-sm text-ink-500 dark:text-neutral-400">
                    {androidUpdate.versionName ? `Whisper v${String(androidUpdate.versionName).replace(/^v/i, "")}` : "A new version of Whisper"}
                  </p>
                </div>
              </div>
              {androidUpdate.notes && <div className="mt-5 rounded-2xl bg-fog-50 p-4 dark:bg-white/5">
                <p className="text-xs font-semibold text-ink-500 dark:text-neutral-400">What’s new</p>
                <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed text-ink-700 dark:text-neutral-200">{androidUpdate.notes}</p>
              </div>}
              {updateBusy && (
                <div className="mt-5" role="status" aria-live="polite">
                  <div className="flex items-center justify-between gap-2 text-xs font-medium text-ink-600 dark:text-neutral-300">
                    <span>Downloading and verifying…</span>
                    {updateProgress?.total > 0 && <span>{Math.min(100, Math.max(0, Math.round((updateProgress.downloaded / updateProgress.total) * 100)))}%</span>}
                  </div>
                  <div className="mt-2 h-2 overflow-hidden rounded-full bg-fog-200 dark:bg-white/10">
                    <span className={`block h-full rounded-full bg-iris-600 transition-all ${updateProgress?.total ? "" : "animate-pulse"}`} style={{ width: updateProgress?.total ? `${Math.min(100, Math.max(0, (updateProgress.downloaded / updateProgress.total) * 100))}%` : "30%" }} />
                  </div>
                </div>
              )}
              <div className="mt-5 flex flex-col gap-2">
                <button type="button" onClick={installAndroidUpdate} disabled={updateBusy} className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-iris-600 px-4 py-3 text-sm font-bold text-ink-950 transition hover:bg-iris-700 active:scale-[0.98] disabled:cursor-wait disabled:opacity-70">
                  <FiDownload size={17} />{updateBusy ? "Downloading…" : "Download update"}
                </button>
                {!updateBusy && <button type="button" onClick={() => setAndroidUpdate(null)} className="min-h-11 w-full rounded-xl px-4 py-2 text-sm font-semibold text-ink-600 transition hover:bg-fog-100 dark:text-neutral-300 dark:hover:bg-white/10">Later</button>}
              </div>
              <p className="mt-3 text-center text-xs leading-5 text-ink-500 dark:text-neutral-400">Confirm the installation when Android asks.</p>
          </section>
        </div>
      )}
      <Toaster />
    </ConfirmationProvider>
  );
}

export default App;
