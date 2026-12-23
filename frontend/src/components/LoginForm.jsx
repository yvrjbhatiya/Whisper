import { useState } from "react";
import { FiArrowRight, FiEye, FiEyeOff, FiUser, FiMail, FiLock, FiMessageCircle } from "react-icons/fi";
import { notify } from "../lib/notify";
import { apiFetch } from "../lib/api";
import { firebaseAuth } from "../lib/firebaseAuth";
import { createUserWithEmailAndPassword, deleteUser, sendPasswordResetEmail, signInWithCustomToken, signInWithEmailAndPassword } from "firebase/auth";

import logo from "../images/logo.svg";
import LoadingScreen from "./LoadingScreen";

const USERNAME_RE = /^[a-zA-Z0-9_]{3,24}$/;

const inputClass =
  "w-full min-h-12 rounded-xl border border-fog-200 bg-fog-50 py-3 pl-11 pr-4 text-base outline-none transition placeholder:text-ink-400 focus:border-iris-500 focus:ring-2 focus:ring-iris-500/20 dark:border-white/10 dark:bg-coal dark:placeholder:text-neutral-500";
const labelClass = "mb-2 block text-sm font-semibold";
const iconClass = "pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-ink-400 dark:text-neutral-400";

function LoginForm({ onLogin }) {
  const [mode, setMode] = useState("login");
  const [form, setForm] = useState({ username: "", email: "", password: "", code: "" });
  const [busy, setBusy] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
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
      setBusy(true);
      try {
        await sendPasswordResetEmail(firebaseAuth, email);
        notify.success("Check your inbox for Firebase's password reset link.", { title: "Reset email sent" });
        setForm({ username: "", email: "", password: "", code: "" });
        setMode("login");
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
      if (isSignup) {
        let credential;
        try {
          credential = await createUserWithEmailAndPassword(firebaseAuth, form.email.trim().toLowerCase(), form.password);
          const token = await credential.user.getIdToken();
          const data = await apiFetch("/api/users/firebase-signup", { method: "POST", body: { username, token } });
          onLogin({ token, user: data.user });
          return;
        } catch (error) {
          // Do not leave an unusable Firebase-only account after a duplicate username.
          if (credential?.user) await deleteUser(credential.user).catch(() => {});
          throw error;
        }
      }

      if (username.includes("@")) {
        const credential = await signInWithEmailAndPassword(firebaseAuth, username.toLowerCase(), form.password);
        const token = await credential.user.getIdToken();
        const data = await apiFetch("/api/users/me", { token });
        onLogin({ token, user: data.user });
        return;
      }

      const data = await apiFetch(`/api/users/${isSignup ? "signup" : "login"}`, {
        method: "POST",
        body: { username, email: form.email.trim().toLowerCase(), password: form.password },
      });

      if (data.firebaseCustomToken) {
        const credential = await signInWithCustomToken(firebaseAuth, data.firebaseCustomToken);
        onLogin({ token: await credential.user.getIdToken(), user: data.user });
      } else onLogin(data);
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

  const switchMode = (next) => {
    setShowPassword(false);
    setMode(next);
  };

  return (
    <main className="h-app overflow-y-auto bg-fog-50 text-ink-900 dark:bg-coal dark:text-neutral-100">
      <div className="relative flex min-h-full flex-col items-center justify-center px-4 pb-[calc(var(--safe-bottom,0px)+2rem)] pt-[calc(var(--safe-top,0px)+2rem)] sm:px-6">
        <div className="w-full max-w-sm animate-pop sm:max-w-[420px]">
          <div className="mb-6 flex items-center justify-center gap-3 sm:mb-8">
            <img src={logo} alt="" width={56} height={56} className="h-12 w-12 rounded-2xl object-contain sm:h-14 sm:w-14" />
            <span className="font-display text-3xl font-extrabold tracking-tight sm:text-4xl">Whisper</span>
          </div>

          <form onSubmit={submit} noValidate className="space-y-5 rounded-2xl border border-fog-200 bg-white p-5 dark:border-white/10 dark:bg-coal-raised sm:rounded-3xl sm:p-7">
            <div className="space-y-1.5 text-center">
              <h1 className="font-display text-2xl font-bold tracking-tight sm:text-3xl">
                {isReset ? "Reset password" : isSignup ? "Create your account" : "Welcome back"}
              </h1>
              <p className="text-sm leading-relaxed text-ink-500 dark:text-neutral-400">
                {isReset ? "Enter your registered email to receive a reset link." : isSignup ? "Start your first conversation." : "Sign in to continue to Whisper."}
              </p>
            </div>

            {!isReset && (
              <div>
                <label htmlFor="username" className={labelClass}>{isSignup ? "Username" : "Email or username"}</label>
                <div className="relative">
                  <FiUser size={18} className={iconClass} />
                  <input id="username" required autoCapitalize="none" autoCorrect="off" spellCheck={false} autoComplete="username" value={form.username} onChange={change("username")} maxLength={isSignup ? 24 : 254} placeholder={isSignup ? "e.g. moonwalker" : "Email or username"} className={inputClass} />
                </div>
                {isSignup && <p className="mt-2 text-xs text-ink-500 dark:text-neutral-400">3–24 letters, numbers, or underscores. Must be unique.</p>}
              </div>
            )}

            {(isSignup || isReset) && (
              <div>
                <label htmlFor="email" className={labelClass}>Email</label>
                <div className="relative">
                  <FiMail size={18} className={iconClass} />
                  <input id="email" type="email" required autoComplete="email" value={form.email} onChange={change("email")} placeholder="you@example.com" className={inputClass} />
                </div>
                {isSignup && <p className="mt-2 text-xs text-ink-500 dark:text-neutral-400">Your email is never shown publicly.</p>}
              </div>
            )}

            {!isReset && (
              <div>
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <label htmlFor="password" className="text-sm font-semibold">Password</label>
                  {!isSignup && <button type="button" onClick={() => switchMode("reset")} className="text-xs font-medium text-iris-600 hover:underline dark:text-iris-300">Forgot password?</button>}
                </div>
                <div className="relative">
                  <FiLock size={18} className={iconClass} />
                  <input id="password" type={showPassword ? "text" : "password"} required autoComplete={isSignup ? "new-password" : "current-password"} value={form.password} onChange={change("password")} placeholder={isSignup ? "At least 8 characters" : "Enter your password"} className={`${inputClass} !pr-12`} />
                  <button type="button" onClick={() => setShowPassword(v => !v)} aria-label={showPassword ? "Hide password" : "Show password"} aria-pressed={showPassword} className="absolute right-2 top-1/2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-lg text-ink-500 transition hover:bg-fog-200 dark:text-neutral-400 dark:hover:bg-white/10">
                    {showPassword ? <FiEyeOff size={18} /> : <FiEye size={18} />}
                  </button>
                </div>
              </div>
            )}

            <button type="submit" disabled={busy} className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-iris-600 px-4 py-3 text-sm font-semibold text-white transition hover:bg-iris-700 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50">
              {isReset ? "Send reset link" : isSignup ? "Create account" : "Sign in"}
              <FiArrowRight size={17} />
            </button>

            <div className="space-y-1 text-center text-sm">
              {!isReset && <p className="text-ink-500 dark:text-neutral-400">{isSignup ? "Already have an account?" : "Don't have an account?"}</p>}
              <button type="button" onClick={() => switchMode(isSignup || isReset ? "login" : "signup")} className="font-semibold text-iris-600 transition hover:underline dark:text-iris-300">
                {isSignup ? "Sign in" : isReset ? "Back to sign in" : "Create an account"}
              </button>
            </div>
          </form>

          <div className="mt-6 flex items-center justify-center gap-2 text-xs text-ink-400 dark:text-neutral-500">
            <FiMessageCircle size={14} />
            <span>Made for conversations.</span>
          </div>
        </div>
      </div>
    </main>
  );
}

export default LoginForm;
