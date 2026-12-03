import { useState } from "react";
import { FiMoon, FiSun, FiArrowRight } from "react-icons/fi";
import { notify } from "../lib/notify";
import { apiFetch } from "../lib/api";

import logo from "../images/logo.svg";
import LoadingScreen from "./LoadingScreen";

const USERNAME_RE = /^[a-zA-Z0-9_]{3,24}$/;

// Mobile-first: compact by default, original sizes restored from `sm:` (640px) up.
// Note: iOS auto-zooms inputs with font size under 16px on focus. If that bothers
// you, change `text-sm` to `text-base`.
const inputClass =
  "w-full rounded-lg border border-fog-300 bg-fog-50 px-3 py-2 text-sm outline-none transition focus:border-iris-500 focus:ring-2 focus:ring-iris-500/20 dark:border-white/15 dark:bg-coal-raised sm:rounded-xl sm:px-4 sm:py-3 sm:text-base";

function LoginForm({ onLogin, isDarkTheme, toggleTheme }) {
  const [mode, setMode] = useState("login");
  const [form, setForm] = useState({ username: "", email: "", password: "", code: "" });
  const [busy, setBusy] = useState(false);
  const [resetSent, setResetSent] = useState(false);

  const isSignup = mode === "signup";
  const isReset = mode === "reset";

  const change = (key) => (e) => {
    setForm((prev) => ({ ...prev, [key]: e.target.value }));
  };

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;

    const username = form.username.trim();

    if (isReset) {
      const email = form.email.trim().toLowerCase();
      if (!/^\S+@\S+\.\S+$/.test(email)) {
        notify.error("Enter the email linked to your account.", { title: "Email needed" });
        return;
      }
      if (resetSent && (!/^\d{6}$/.test(form.code.trim()) || form.password.length < 8)) {
        notify.error("Enter the 6-digit code and a password of at least 8 characters.", { title: "Reset details needed" });
        return;
      }
      setBusy(true);
      try {
        if (!resetSent) {
          await apiFetch("/api/users/forgot-password", { method: "POST", body: { email } });
          setResetSent(true);
          notify.success("Check your inbox for a 6-digit code.", { title: "Reset code sent" });
        } else {
          await apiFetch("/api/users/reset-password", { method: "POST", body: { email, code: form.code.trim(), password: form.password } });
          notify.success("Your password has been reset. Sign in with it now.", { title: "Password changed" });
          setForm({ username: "", email: "", password: "", code: "" });
          setResetSent(false);
          setMode("login");
        }
      } catch (error) {
        notify.fail(error, "Couldn't reset your password.");
      } finally {
        setBusy(false);
      }
      return;
    }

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
        body: { username, email: form.email.trim().toLowerCase(), password: form.password },
      });

      if (isSignup) {
        notify.success("Your account is ready. Sign in to start chatting.", {
          title: "Account created",
        });
        setForm({ username, email: "", password: "", code: "" });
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
        className="absolute right-5 top-[calc(var(--safe-top)+5rem)] z-10 grid h-10 w-10 place-items-center rounded-full bg-white/70 text-ink-700 shadow-sm transition hover:scale-105 dark:bg-coal dark:text-neutral-200 sm:right-4 sm:top-6 sm:h-11 sm:w-11"
      >
        {isDarkTheme ? <FiSun size={16} /> : <FiMoon size={16} />}
      </button>

      <div className="w-full max-w-sm animate-pop py-6 sm:max-w-md sm:py-10">
        {/* Logo */}
        <div className="mb-5 flex items-center gap-2 sm:mb-8 sm:gap-3">
          <img
            src={logo}
            alt="Whisper"
            width={40}
            height={40}
            className="h-8 w-8 rounded-lg sm:h-10 sm:w-10 sm:rounded-xl"
          />
          <span className="font-display text-2xl font-extrabold sm:text-3xl">Whisper</span>
        </div>

        {/* Heading */}
        <h1 className="font-display text-3xl font-extrabold leading-[1.05] sm:text-5xl">
          {isReset ? (resetSent ? "Enter your reset code." : "Reset your password.") : isSignup ? "Create your account." : "Welcome back."}
        </h1>

        <p className="mt-1.5 text-sm italic text-ink-600/80 dark:text-neutral-300/80 sm:mt-2 sm:text-base">
          {isReset
            ? (resetSent ? "Use the code we emailed you, then choose a new password." : "Enter your account email and we’ll send a reset code.")
            : isSignup
            ? "Pick a unique username. You can update it later from your profile."
            : "Sign in with your username to continue."}
        </p>

        {/* Form */}
        <form
          onSubmit={submit}
          noValidate
          className="mt-5 rounded-2xl border border-fog-200 bg-white/80 p-4 shadow-xl dark:border-white/10 dark:bg-coal sm:mt-8 sm:rounded-3xl sm:p-5"
        >
          {!isReset && <><label htmlFor="username" className="mb-1.5 block text-xs font-semibold sm:mb-2 sm:text-sm">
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
            <p className="mt-1.5 text-[11px] text-ink-600/70 dark:text-neutral-300/80 sm:mt-2 sm:text-xs">
              3–24 letters, numbers, or underscores. It must be unique.
            </p>
          )}</>}

          {(isSignup || isReset) && <>
            <label htmlFor="email" className="mb-1.5 mt-3 block text-xs font-semibold sm:mb-2 sm:mt-4 sm:text-sm">Email</label>
            <input id="email" type="email" required autoComplete="email" value={form.email} onChange={change("email")} placeholder="you@example.com" className={inputClass} />
            {isSignup && <p className="mt-1.5 text-[11px] text-ink-600/70 dark:text-neutral-300/80 sm:mt-2 sm:text-xs">Used only for password recovery. It is never shown publicly.</p>}
          </>}

          {isReset && resetSent && <>
            <label htmlFor="code" className="mb-1.5 mt-3 block text-xs font-semibold sm:mb-2 sm:mt-4 sm:text-sm">6-digit code</label>
            <input id="code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={form.code} onChange={change("code")} placeholder="123456" className={inputClass} />
          </>}

          {(!isReset || resetSent) && <><label
            htmlFor="password"
            className="mb-1.5 mt-3 block text-xs font-semibold sm:mb-2 sm:mt-4 sm:text-sm"
          >
            {isReset ? "New password" : "Password"}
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
          /></>}

          {/* Submit */}
          <button
            type="submit"
            disabled={busy}
            className="mt-4 flex w-full items-center justify-center gap-2 rounded-lg bg-iris-600 py-2.5 text-sm font-semibold text-white transition hover:bg-iris-700 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 sm:mt-5 sm:rounded-xl sm:py-3 sm:text-base"
          >
            {isReset ? (resetSent ? "Set new password" : "Send reset code") : isSignup ? "Create account" : "Sign in"}
            <FiArrowRight size={16} />
          </button>

          {/* Navigation */}
          <div className="mt-3 flex items-center justify-between gap-3 text-xs sm:mt-4 sm:text-sm">
            <button
              type="button"
              onClick={() => { setMode(isSignup ? "login" : "signup"); setResetSent(false); }}
              className="text-iris-600 transition hover:text-iris-700 dark:text-iris-400"
            >
              {isSignup ? "Already have an account? Sign in" : "Create an account"}
            </button>
            {!isSignup && <button type="button" onClick={() => { setMode(isReset ? "login" : "reset"); setResetSent(false); }} className="text-iris-600 transition hover:text-iris-700 dark:text-iris-400">{isReset ? "Back to sign in" : "Forgot password?"}</button>}
          </div>
        </form>
      </div>
    </main>
  );
}

export default LoginForm;
