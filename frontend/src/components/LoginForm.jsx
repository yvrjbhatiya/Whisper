import { useState } from "react";
import { FiMoon, FiSun, FiArrowRight } from "react-icons/fi";
import { notify } from "../lib/notify";
import { apiFetch } from "../lib/api";

import logo from "../images/logo.png";
import LoadingScreen from "./LoadingScreen";

const USERNAME_RE = /^[a-zA-Z0-9_]{3,24}$/;

const inputClass =
  "w-full rounded-xl border border-fog-300 bg-fog-50 px-4 py-3 outline-none transition focus:border-iris-500 focus:ring-2 focus:ring-iris-500/20 dark:border-white/15 dark:bg-black/30";

function LoginForm({ onLogin, isDarkTheme, toggleTheme }) {
  const [mode, setMode] = useState("login");
  const [form, setForm] = useState({ username: "", password: "" });
  const [busy, setBusy] = useState(false);

  const isSignup = mode === "signup";

  const change = (key) => (e) => {
    setForm((prev) => ({ ...prev, [key]: e.target.value }));
  };

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;

    const username = form.username.trim();

    // Catch the obvious problems here so the user gets an instant, specific message.
    if (!username) {
      notify.error("Enter your username.", { title: "Username missing" });
      return;
    }
    if (isSignup && !USERNAME_RE.test(username)) {
      notify.error("Use 3–24 letters, numbers, or underscores.", { title: "Invalid username" });
      return;
    }
    if (!form.password) {
      notify.error("Enter your password.", { title: "Password missing" });
      return;
    }
    if (isSignup && form.password.length < 8) {
      notify.error("Password must be at least 8 characters.", { title: "Password too short" });
      return;
    }

    setBusy(true);

    try {
      const data = await apiFetch(`/api/users/${isSignup ? "signup" : "login"}`, {
        method: "POST",
        body: { username, password: form.password },
      });

      if (isSignup) {
        notify.success("Your account is ready. Sign in to start chatting.", {
          title: "Account created",
        });
        setForm({ username, password: "" });
        setMode("login");
        return;
      }

      onLogin(data);
    } catch (error) {
      notify.fail(error, isSignup ? "Couldn't create your account." : "Couldn't sign you in.", {
        // A wrong password is a 401 from the *login* request, not an expired session.
        title: error.status === 401 ? "Sign in failed" : undefined,
      });
    } finally {
      setBusy(false);
    }
  };

  // Completely replace login UI while loading
  if (busy) {
    return <LoadingScreen />;
  }

  return (
    <main className="h-app aurora relative flex items-center justify-center overflow-y-auto bg-fog-50 px-4 text-ink-900 dark:bg-coal dark:text-neutral-100 safe-t">
      {/* Theme toggle */}
      <button
        type="button"
        onClick={toggleTheme}
        aria-label="Toggle theme"
        className="absolute right-4 top-4 z-10 grid h-11 w-11 place-items-center rounded-full bg-white/70 text-ink-700 shadow-sm transition hover:scale-105 dark:bg-black/35 dark:text-neutral-200"
      >
        {isDarkTheme ? <FiSun size={18} /> : <FiMoon size={18} />}
      </button>

      <div className="w-full max-w-md animate-pop py-10">
        {/* Logo */}
        <div className="mb-8 flex items-center gap-3">
          <img src={logo} alt="Whisper" width={40} height={40} className="rounded-xl" />
          <span className="font-display text-3xl font-bold">Whisper</span>
        </div>

        {/* Heading */}
        <h1 className="font-display text-4xl font-extrabold leading-[1.05] sm:text-5xl">
          {isSignup ? "Create your account." : "Welcome back."}
        </h1>

        <p className="mt-2 text-ink-600/80 dark:text-neutral-300/80 italic">
          {isSignup
            ? "Pick a unique username. You can update it later from your profile."
            : "Sign in with your username to continue."}
        </p>

        {/* Form */}
        <form
          onSubmit={submit}
          noValidate
          className="mt-8 rounded-3xl border border-fog-200 bg-white/80 p-5 shadow-xl dark:border-white/10 dark:bg-black/35"
        >
          <label htmlFor="username" className="mb-2 block text-sm font-semibold">
            Username
          </label>
          <input
            id="username"
            autoFocus
            required
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            autoComplete="username"
            value={form.username}
            onChange={change("username")}
            maxLength={24}
            placeholder="e.g. moonwalker"
            className={inputClass}
          />
          {isSignup && (
            <p className="mt-2 text-xs text-ink-600/70 dark:text-neutral-300/80">
              3–24 letters, numbers, or underscores. It must be unique.
            </p>
          )}

          <label htmlFor="password" className="mb-2 mt-4 block text-sm font-semibold">
            Password
          </label>
          <input
            id="password"
            type="password"
            required
            autoComplete={isSignup ? "new-password" : "current-password"}
            value={form.password}
            onChange={change("password")}
            placeholder={isSignup ? "At least 8 characters" : "Enter your password"}
            className={inputClass}
          />

          {/* Submit */}
          <button
            type="submit"
            disabled={busy}
            className="mt-5 flex w-full items-center justify-center gap-2 rounded-xl bg-iris-600 py-3 font-semibold text-white transition hover:bg-iris-700 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isSignup ? "Create account" : "Sign in"}
            <FiArrowRight size={18} />
          </button>

          {/* Navigation */}
          <div className="mt-4 text-sm">
            <button
              type="button"
              onClick={() => setMode(isSignup ? "login" : "signup")}
              className="text-iris-600 transition hover:text-iris-700 dark:text-iris-400"
            >
              {isSignup ? "Already have an account? Sign in" : "Create an account"}
            </button>
          </div>
        </form>
      </div>
    </main>
  );
}

export default LoginForm;
