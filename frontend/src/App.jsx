import { useState, useEffect, useRef, useCallback } from "react";
import Chat from "./components/Chat";
import LoginForm from "./components/LoginForm";
import LoadingScreen from "./components/LoadingScreen";
import { notify, Toaster } from "./lib/notify";
import useViewportHeight from "./lib/useViewportHeight";

const IDLE_LOGOUT_MS = 15 * 60 * 1000;

function initialTheme() {
  return localStorage.getItem("whisperTheme") === "dark";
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
  const [isLoading, setIsLoading] = useState(true);
  const idleTimer = useRef(null);

  const handleLogout = useCallback(() => {
    localStorage.removeItem("whisperSession");
    localStorage.removeItem("whisperProfiles"); // cached avatars/rooms belong to the signed-out user
    localStorage.removeItem("whisperRooms");
    setSession(null);
    clearTimeout(idleTimer.current);
  }, []);

  const resetIdle = useCallback(() => {
    clearTimeout(idleTimer.current);
    idleTimer.current = setTimeout(handleLogout, IDLE_LOGOUT_MS);
  }, [handleLogout]);

  const handleLogin = (data) => {
    localStorage.setItem("whisperSession", JSON.stringify(data));
    setSession(data);
  };

  const toggleTheme = () => {
    setIsDarkTheme((prev) => !prev);
  };
  useEffect(() => {
    document.documentElement.classList.toggle("dark", isDarkTheme);

    localStorage.setItem("whisperTheme", isDarkTheme ? "dark" : "light");

    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute("content", isDarkTheme ? "#25272d" : "#f7f8fc");
  }, [isDarkTheme]);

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

  // Signed-in users already have everything they need locally, so skip the splash screen.
  // First-time visitors get a very short one.
  useEffect(() => {
    if (session) {
      setIsLoading(false);
      return;
    }
    const t = setTimeout(() => setIsLoading(false), 200);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Idle logout: any real interaction (incl. typing and touch) keeps you signed in.
  useEffect(() => {
    if (!session) return;
    const events = ["mousemove", "keydown", "click", "touchstart"];
    events.forEach((e) =>
      window.addEventListener(e, resetIdle, { passive: true }),
    );
    resetIdle();
    return () => {
      events.forEach((e) => window.removeEventListener(e, resetIdle));
      clearTimeout(idleTimer.current);
    };
  }, [session, resetIdle]);

  const isSignedIn = Boolean(session?.token && session?.user?.username);

  const screen = isLoading ? (
    <LoadingScreen />
  ) : isSignedIn ? (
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
      <Toaster />
    </>
  );
}

export default App;
