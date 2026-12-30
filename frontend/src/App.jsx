import { AccountActions } from "./lib/useActions";
import { createActions, mergeAccount } from "./lib/actionState";
import { lazy, Suspense, useLayoutEffect, useState, useEffect, useCallback, useRef } from "react";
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
import { discardNotificationReplies, removePushNotifications } from "./lib/pushNotifications";
import { currentSessionToken, isFirebaseToken } from "./lib/sessionToken";
import { closeChatStorage, openChatStorage, purgeChatStorage, retryStorageCleanup } from "./lib/localDb";
import { setAttachmentAccount } from "./lib/attachmentCache";
import { API_URL } from "./lib/config";
import { parseSession, persistSession, readWebSession, restoreNativeSession, sessionKey, usesNativeSession } from "./lib/sessionPersistence";
import {
  addUpdateProgressListener,
  checkForAndroidUpdate,
  downloadAndInstallAndroidUpdate,
} from "./lib/appUpdater";

const loadChat = () => import("./components/Chat");
const Chat = lazy(loadChat);
const LoginForm = lazy(() => import("./components/LoginForm"));
const endChatSession = () => window.dispatchEvent(new Event("whisper:session-ended"));
const revokeRemoteSession = (token) => {
  if (!token || !navigator.onLine) return;
  void fetch(`${API_URL}/api/users/logout`, { method: "POST",
    headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(8000) }).catch(() => {});
};
const windowTheme = registerPlugin("WindowTheme");
const systemFontScalePlugin = registerPlugin("SystemFontScale");

function initialThemeMode() {
  let saved;
  try { saved = localStorage.getItem("whisperThemeMode"); } catch { /* empty */ }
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

function PreferenceScope({ children }) {
  const [actions] = useState(() => ({
    privacySettings: createActions(), notificationSettings: createActions(), avatar: createActions(),
  }));
  return <AccountActions.Provider value={actions}>{children}</AccountActions.Provider>;
}

function App() {
  useViewportHeight();
  useEffect(() => {
    try {
      localStorage.removeItem("whisperRememberedUser");
      localStorage.removeItem("whisperPushToken");
    } catch { /* empty */ }
  }, []);
  const [themeMode, setThemeMode] = useState(initialThemeMode);
  const [fontSizeMode, setFontSizeMode] = useState(initialFontSizeMode);
  const [systemFontScale, setSystemFontScale] = useState(1);
  const [isDarkTheme, setIsDarkTheme] = useState(() => {
    const mode = initialThemeMode();
    return mode === "dark" ? true : mode === "light" ? false : systemIsDark();
  });
  const [session, setSession] = useState(() => usesNativeSession ? null : readWebSession());
  const sessionRef = useRef(session);
  const authEpoch = useRef(0);
  const [openingSession, setOpeningSession] = useState(usesNativeSession);
  const applySession = useCallback((next) => {
    sessionRef.current = next;
    setAttachmentAccount(next?.user?.id);
    setSession(next);
  }, []);
  const saveSession = useCallback((next, login = false) => {
    const previous = sessionRef.current;
    const canPersist = () => usesNativeSession || login || Boolean(previous && readWebSession()?.token === previous.token);
    if (!canPersist()) return;
    applySession(next);
    Promise.resolve().then(() => {
      if (sessionRef.current === next && canPersist()) return persistSession(next);
    }).catch(() => notify.warning("Whisper couldn't save this session on the device.", { toastId: "save-session" }));
  }, [applySession]);
  useEffect(() => {
    let active = true;
    retryStorageCleanup().catch(() => {});
    if (!usesNativeSession) {
      setAttachmentAccount(sessionRef.current?.user?.id);
      const onStorage = (event) => {
        if (event.key !== sessionKey && event.key !== null) return;
        const next = parseSession(event.newValue);
        const previous = sessionRef.current;
        if (previous && String(previous.user.id) !== String(next?.user?.id)) {
          authEpoch.current++;
          endChatSession();
          applySession(null);
          closeChatStorage(previous.user.id)?.catch(() => {});
        } else if (previous && next) applySession({ ...next, user: mergeAccount(previous.user, next.user) });
      };
      window.addEventListener("storage", onStorage);
      return () => window.removeEventListener("storage", onStorage);
    }
    const epoch = authEpoch.current;
    restoreNativeSession().then((saved) => {
      if (active && epoch === authEpoch.current) applySession(saved);
    }).catch(() => {
      if (active) notify.warning("Whisper couldn't open the saved session. Sign in to continue.");
    }).finally(() => { if (active) setOpeningSession(false); });
    return () => { active = false; };
  }, [applySession]);
  useEffect(() => {
    if (session?.token) loadChat().catch(() => {});
  }, [session?.token]);
  useEffect(() => {
    if (session?.user?.id) openChatStorage(session.user.id).catch(() => {});
  }, [session?.user?.id]);
  const [androidUpdate, setAndroidUpdate] = useState(null);
  const [updateBusy, setUpdateBusy] = useState(false);
  const [updateProgress, setUpdateProgress] = useState(null);
  const handleLogout = useCallback((options) => {
    const previous = sessionRef.current;
    if (options?.accountDeleted === true && options.accountId && String(previous?.user?.id) !== String(options.accountId)) {
      purgeChatStorage(options.accountId, { discardPending: true }).catch(() => notify.warning("Whisper will retry clearing local chat data."));
      discardNotificationReplies(options.accountId).catch(() => notify.warning("Android notification cleanup could not finish."));
      return;
    }
    if (!previous) return;
    authEpoch.current++;
    const token = previous.token;
    const accountDeleted = options?.accountDeleted === true;
    endChatSession();
    applySession(null);
    try {
      persistSession(null).catch(() => notify.warning("Whisper will retry clearing the saved session on restart."));
    } catch { /* empty */ }
    purgeChatStorage(previous.user.id, { discardPending: accountDeleted }).catch(() => notify.warning("Whisper will retry clearing local chat data."));
    removePushNotifications({ owner: previous.user.id, accountDeleted }).catch(() => notify.warning("Android notification cleanup could not finish."));
    if (!accountDeleted) revokeRemoteSession(token);
    void signOut(firebaseAuth).catch(() => notify.warning("Whisper couldn't clear the Firebase sign-in."));
  }, [applySession]);

  const handleLogin = (data) => {
    const previous = sessionRef.current || (!usesNativeSession && readWebSession());
    authEpoch.current++;
    if (previous && String(previous.user.id) !== String(data.user.id)) {
      endChatSession();
      revokeRemoteSession(previous.token);
      removePushNotifications({ owner: previous.user.id }).catch(() => {});
      purgeChatStorage(previous.user.id).catch(() => {});
    }
    saveSession(data, true);
  };

  const toggleTheme = () => setThemeMode(isDarkTheme ? "light" : "dark");

  useEffect(() => {
    let active = true;
    const readAndroidFontScale = async () => {
      if (document.hidden || Capacitor.getPlatform() !== "android") return;
      try {
        const { scale } = await systemFontScalePlugin.getScale();
        if (active && Number.isFinite(scale) && scale > 0) setSystemFontScale(scale);
      } catch {
        console.warn("Could not read Android font scale.");
      }
    };
    readAndroidFontScale();
    document.addEventListener("visibilitychange", readAndroidFontScale);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", readAndroidFontScale);
    };
  }, []);

  useEffect(() => {
    try { localStorage.setItem("whisperFontSize", fontSizeMode); } catch { /* empty */ }
    if (fontSizeMode === "system" && Capacitor.getPlatform() !== "android") {
      document.documentElement.style.fontSize = "100%";
    } else {
      const rootSize = fontSizeMode === "system" ? 16 * systemFontScale : fontSizeRoots[fontSizeMode];
      document.documentElement.style.fontSize = `${rootSize || 16}px`;
    }
    return () => { document.documentElement.style.removeProperty("font-size"); };
  }, [fontSizeMode, systemFontScale]);

  useEffect(() => {
    try { localStorage.setItem("whisperThemeMode", themeMode); } catch { /* empty */ }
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

  useEffect(() => {
    let cancelled = false;
    const unsubscribe = onIdTokenChanged(firebaseAuth, async (firebaseUser) => {
      const previous = sessionRef.current;
      if (!firebaseUser || !isFirebaseToken(previous?.token)) return;
      const epoch = authEpoch.current;
      try {
        const token = await currentSessionToken(previous.token);
        if (!token || epoch !== authEpoch.current) return;
        if (!firebaseUser.emailVerified || !firebaseUser.email ||
            previous.user.email?.toLowerCase() === firebaseUser.email.toLowerCase()) return;
        const data = await apiFetch("/api/users/me/sync-email", { method: "POST", token }).catch((error) => {
          if (!isRetryable(error) && error.status !== 401) notify.fail(error, "Couldn't sync your email. Try again in Account.");
        });
        if (!cancelled && epoch === authEpoch.current && firebaseAuth.currentUser === firebaseUser && String(data?.user?.id) === String(previous.user.id)) {
          const current = sessionRef.current;
          saveSession({ token: current.token, user: mergeAccount(current.user, data.user, { email: true }) });
        }
      } catch (error) {
        if (!cancelled && epoch === authEpoch.current && error.code === "auth/session-changed") handleLogout();
      }
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [openingSession, saveSession, handleLogout]);

  useEffect(() => {
    const onToken = (event) => {
      const { token, previousToken } = event.detail || {};
      if (!token) return;
      const current = sessionRef.current;
      if (current?.token === previousToken) saveSession({ ...current, token });
    };
    window.addEventListener("whisper:token-refreshed", onToken);
    return () => window.removeEventListener("whisper:token-refreshed", onToken);
  }, [saveSession]);

  useLayoutEffect(() => {
    document.documentElement.classList.toggle("dark", isDarkTheme);

    try { localStorage.setItem("whisperTheme", isDarkTheme ? "dark" : "light"); } catch { /* empty */ }

    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute("content", isDarkTheme ? "#141414" : "#f5f7fd");

    if (Capacitor.getPlatform() === "android") {
      windowTheme.setMode({ mode: themeMode }).catch(() => {});
      SystemBars.setStyle({ style: isDarkTheme ? SystemBarsStyle.Dark : SystemBarsStyle.Light })
        .catch(() => console.warn("Couldn't update Android system bar style."));
    }
  }, [isDarkTheme, themeMode]);

  useEffect(() => {
    const onUnauthorized = (event) => {
      const saved = sessionRef.current;
      if (!saved || ![event.detail?.token, event.detail?.previousToken].includes(saved.token)) return;
      handleLogout();
      notify.warning("Your session expired. Please sign in again.", { toastId: "session-expired" });
    };
    window.addEventListener("whisper:unauthorized", onUnauthorized);
    return () => window.removeEventListener("whisper:unauthorized", onUnauthorized);
  }, [handleLogout]);

  useEffect(() => {
    const onRejection = (event) => {
      const reason = event.reason;
      if (reason?.name === "AbortError") return;
      console.error("Unhandled application rejection.");
      notify.warning("Something unexpected happened. Please try again.", {
        toastId: "unhandled-error",
      });
    };
    window.addEventListener("unhandledrejection", onRejection);
    return () => window.removeEventListener("unhandledrejection", onRejection);
  }, []);

  const isSignedIn = Boolean(session?.token && session?.user?.username);

  useEffect(() => {
    if (!isSignedIn) return undefined;
    let cancelled = false;
    checkForAndroidUpdate()
      .then((update) => {
        if (!cancelled && update) setAndroidUpdate(update);
      })
      .catch(() => {});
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

  const epoch = authEpoch.current;
  const handleProfileChange = useCallback((incoming, fields) => {
    const previous = sessionRef.current;
    if (!previous || authEpoch.current !== epoch) return;
    const user = mergeAccount(previous.user, incoming, fields);
    if (user !== previous.user) saveSession({ ...previous, user });
  }, [saveSession, epoch]);

  const screen = openingSession ? <LoadingScreen /> : isSignedIn ? (
    <PreferenceScope key={epoch}>
    <Chat
      key={session.user.id}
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
    </PreferenceScope>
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
