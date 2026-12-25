
import { useState } from "react";
import {
  FiMail,
  FiChevronRight,
  FiTrash2,
  FiAlertTriangle,
  FiCheckCircle,
} from "react-icons/fi";

import {
  EmailAuthProvider,
  reauthenticateWithCredential,
  reload,
  verifyBeforeUpdateEmail,
} from "firebase/auth";

import { firebaseAuth } from "../lib/firebaseAuth";
import { apiFetch } from "../lib/api";
import { clearCachedAttachments } from "../lib/attachmentCache";

const inputClass =
  "mt-1.5 block min-h-11 w-full min-w-0 rounded-xl border border-fog-300 bg-fog-50 px-3 py-2.5 text-base text-ink-900 outline-none transition focus:border-iris-500 focus:ring-2 focus:ring-iris-500/10 dark:border-white/15 dark:bg-coal dark:text-white";

const secondaryButton =
  "inline-flex min-h-11 w-full min-w-0 items-center justify-center gap-2 rounded-xl border border-iris-500/30 bg-iris-500/10 px-4 py-2.5 text-center text-sm font-semibold text-iris-600 transition hover:bg-iris-500/20 disabled:cursor-not-allowed disabled:opacity-50 dark:text-iris-300";

const primaryButton =
  "inline-flex min-h-11 w-full min-w-0 items-center justify-center gap-2 rounded-xl bg-iris-600 px-4 py-2.5 text-center text-sm font-semibold text-ink-950 transition hover:bg-iris-700 disabled:cursor-not-allowed disabled:opacity-50";

export default function AccountPage({
  user,
  token,
  onSave,
  onLogout,
}) {
  const [open, setOpen] = useState(false);
  const [newEmail, setNewEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deletePassword, setDeletePassword] = useState("");
  const [deleteError, setDeleteError] = useState("");
  const [deleting, setDeleting] = useState(false);

  const toggleEmailChange = () => {
    setOpen((value) => !value);
    setError("");
    setMessage("");
    setPassword("");
  };

  const cancelDelete = () => {
    setConfirmDelete(false);
    setDeletePassword("");
    setDeleteError("");
  };

  const deleteAccount = async () => {
    setDeleteError("");

    if (!deletePassword) {
      return setDeleteError("Enter your current password.");
    }

    setDeleting(true);

    try {
      const account = firebaseAuth.currentUser;
      let authToken = token;

      if (account?.email) {
        await reauthenticateWithCredential(
          account,
          EmailAuthProvider.credential(
            account.email,
            deletePassword
          )
        );

        authToken = await account.getIdToken(true);
      }

      await apiFetch("/api/users/me", {
        method: "DELETE",
        token: authToken,
        body: account?.email
          ? {}
          : { password: deletePassword },
        timeout: 120000,
      });

      await clearCachedAttachments(user.id).catch(() => {});
      onLogout();
    } catch (err) {
      const credentialError = [
        "auth/invalid-credential",
        "auth/wrong-password",
        "auth/invalid-login-credentials",
      ].includes(err.code);

      setDeleteError(
        credentialError
          ? "Current password is incorrect."
          : err.status
          ? err.message
          : "Couldn't delete account. Check your connection."
      );
    } finally {
      setDeletePassword("");
      setDeleting(false);
    }
  };

  const requestChange = async () => {
    const email = newEmail.trim().toLowerCase();

    setError("");
    setMessage("");

    if (!/^\S+@\S+\.\S+$/.test(email) || email.length > 254) {
      return setError("Enter a valid new email address.");
    }

    const account = firebaseAuth.currentUser;

    if (!account?.email) {
      return setError(
        "Sign out and sign in with your email before changing it."
      );
    }

    if (email === account.email.toLowerCase()) {
      return setError("Enter a different email address.");
    }

    if (!password) {
      return setError("Enter your current password.");
    }

    setBusy(true);

    try {
      await apiFetch("/api/users/me/prepare-email-change", {
        method: "POST",
        token,
        body: { email },
      });

      await reauthenticateWithCredential(
        account,
        EmailAuthProvider.credential(account.email, password)
      );

      await verifyBeforeUpdateEmail(account, email);

      setMessage(
        `Check ${email}, then tap “I've verified”.`
      );
    } catch (err) {
      const errors = {
        "auth/invalid-credential":
          "Current password is incorrect.",
        "auth/wrong-password":
          "Current password is incorrect.",
        "auth/email-already-in-use":
          "That email cannot be used.",
        "auth/too-many-requests":
          "Too many attempts. Please try again later.",
        "auth/requires-recent-login":
          "Please sign out and sign in again.",
      };

      setError(
        errors[err.code] ||
          (err.status
            ? err.message
            : "Couldn't send the verification email. Please try again.")
      );
    } finally {
      setPassword("");
      setBusy(false);
    }
  };

  const confirmChange = async () => {
    setError("");

    const account = firebaseAuth.currentUser;
    const expectedEmail = newEmail.trim().toLowerCase();

    if (!account) {
      return setError(
        "Sign in again before checking verification."
      );
    }

    if (!expectedEmail) {
      return setError(
        "Enter the new email address you verified."
      );
    }

    setBusy(true);

    try {
      await reload(account);

      const freshToken = await account.getIdToken(true);

      const data = await apiFetch("/api/users/me/sync-email", {
        method: "POST",
        token: freshToken,
        body: { expectedEmail },
      });

      onSave(data.user);

      setMessage("Your email has been updated.");
      setNewEmail("");
      setPassword("");
      setOpen(false);
    } catch (err) {
      setError(
        err.status
          ? err.message
          : "Couldn't confirm the email change. Please try again."
      );
    } finally {
      setBusy(false);
    }
  };

  const rowClass = "group flex min-h-[72px] w-full min-w-0 items-center gap-3 rounded-xl p-3 text-left transition hover:bg-fog-100 disabled:opacity-50 dark:hover:bg-white/5";
  const cardClass = "min-w-0 overflow-hidden rounded-2xl border border-fog-200 bg-white p-1 dark:border-white/10 dark:bg-coal-raised";
  const panelClass = "mx-3 mb-3 min-w-0 space-y-4 border-t border-fog-200 pt-4 dark:border-white/10";
  const descriptionClass = "px-1 text-sm leading-relaxed text-ink-500 dark:text-neutral-400";

  return (
    <div className="w-full min-w-0 space-y-5">
      <section className="space-y-2">
        <p className={descriptionClass}>Manage your email.</p>
      <div className={cardClass}>
        <button type="button" disabled={busy || deleting} onClick={() => { cancelDelete(); toggleEmailChange(); }} aria-expanded={open} className={rowClass}>
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-fog-100 text-iris-600 dark:bg-white/5 dark:text-iris-300">
            <FiMail size={18} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold">Email address</span>
            <span className="mt-0.5 block break-words [overflow-wrap:anywhere] text-xs text-ink-500 dark:text-neutral-400">{user.email || "No email available"}</span>
          </span>
          <FiChevronRight size={17} className={`shrink-0 text-ink-400 transition-transform ${open ? "rotate-90" : ""}`} />
        </button>
          {/* Change Email Form */}
          {open && (
            <div className={panelClass}>

              <div className="space-y-1">
                <h3 className="text-sm font-semibold">
                  Update email address
                </h3>

                <p className="text-xs leading-relaxed text-ink-500 dark:text-neutral-400">
                  Verify your new email to update it.
                </p>
              </div>

              <div className="grid min-w-0 grid-cols-1 gap-4">

                <label className="block text-sm font-medium">
                  New email

                  <input
                    type="email"
                    autoComplete="email"
                    placeholder="Enter new email"
                    value={newEmail}
                    disabled={busy}
                    onChange={(event) =>
                      setNewEmail(event.target.value)
                    }
                    className={inputClass}
                  />
                </label>

                <label className="block text-sm font-medium">
                  Current password

                  <input
                    type="password"
                    autoComplete="current-password"
                    placeholder="Enter current password"
                    value={password}
                    disabled={busy}
                    onChange={(event) =>
                      setPassword(event.target.value)
                    }
                    className={inputClass}
                  />
                </label>

              </div>

              <div className="grid min-w-0 grid-cols-1 gap-3">

                <button
                  type="button"
                  disabled={busy}
                  onClick={requestChange}
                  className={primaryButton}
                >
                  <FiMail size={15} />

                  {busy
                    ? "Please wait…"
                    : "Send verification link"}
                </button>

                <button
                  type="button"
                  disabled={busy}
                  onClick={confirmChange}
                  className={secondaryButton}
                >
                  <FiCheckCircle size={15} />
                  I've verified
                </button>

              </div>

            </div>
          )}

          {/* Success Message */}
          {message && (
            <div
              role="status"
              className="mx-3 mb-3 flex min-w-0 items-start gap-2 rounded-xl bg-fog-100 p-3 text-xs leading-relaxed text-ink-600 dark:bg-white/5 dark:text-neutral-300"
            >
              <FiCheckCircle
                size={16}
                className="mt-0.5 shrink-0 text-iris-500"
              />

              <span className="min-w-0 break-words">
                {message}
              </span>
            </div>
          )}

          {/* Email Error */}
          {error && (
            <div
              role="alert"
              className="mx-3 mb-3 flex min-w-0 items-start gap-2 rounded-xl bg-red-500/5 p-3 text-xs leading-relaxed text-red-600 dark:text-red-400"
            >
              <FiAlertTriangle
                size={16}
                className="mt-0.5 shrink-0"
              />

              <span className="min-w-0 break-words">{error}</span>
            </div>
          )}


      </div>
      </section>

      <section className="space-y-2">
        <p className={descriptionClass}>Manage your account and data.</p>
        <div className={cardClass}>
        <button type="button" disabled={busy || deleting} onClick={() => { if (open) toggleEmailChange(); if (confirmDelete) cancelDelete(); else setConfirmDelete(true); }} aria-expanded={confirmDelete} className={rowClass}>
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-red-500/10 text-red-600 dark:text-red-400">
            <FiTrash2 size={18} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold text-red-600 dark:text-red-400">Delete account</span>
            <span className="mt-0.5 block text-xs text-ink-500 dark:text-neutral-400">Permanently delete your account.</span>
          </span>
          <FiChevronRight size={17} className={`shrink-0 text-ink-400 transition-transform ${confirmDelete ? "rotate-90" : ""}`} />
        </button>
          {/* Delete Confirmation */}
          {confirmDelete && (
            <div className={panelClass}>

              {/* Warning */}
              <div className="flex min-w-0 items-start gap-3 rounded-xl border border-red-500/20 bg-red-500/5 p-3">

                <FiAlertTriangle
                  size={20}
                  className="mt-0.5 shrink-0 text-red-600 dark:text-red-400"
                />

                <div className="space-y-1">
                  <h3 className="text-sm font-semibold text-red-600 dark:text-red-400">
                    Are you sure?
                  </h3>

                  <p className="text-xs leading-relaxed text-ink-600 dark:text-neutral-300">
                    Your account, direct chats and messages will be deleted for everyone. This cannot be undone.
                  </p>
                </div>

              </div>

              {/* Password Confirmation */}
              <label className="block text-sm font-medium">
                Current password

                <input
                  type="password"
                  autoComplete="current-password"
                  placeholder="Enter current password"
                  value={deletePassword}
                  disabled={deleting}
                  onChange={(event) =>
                    setDeletePassword(event.target.value)
                  }
                  className={inputClass}
                />
              </label>

              {/* Delete Error */}
              {deleteError && (
                <p
                  role="alert"
                  className="text-xs leading-relaxed text-red-600 dark:text-red-400"
                >
                  {deleteError}
                </p>
              )}

              {/* Confirmation Buttons */}
              <div className="grid min-w-0 grid-cols-1 gap-3">

                <button
                  type="button"
                  disabled={deleting}
                  onClick={deleteAccount}
                  className="inline-flex min-h-11 w-full min-w-0 items-center justify-center gap-2 rounded-xl bg-red-600 px-4 py-2.5 text-center text-sm font-semibold text-white transition hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <FiTrash2 size={15} />

                  {deleting
                    ? "Deleting…"
                    : "Permanently delete account"}
                </button>

                <button
                  type="button"
                  disabled={deleting}
                  onClick={cancelDelete}
                  className={secondaryButton}
                >
                  Cancel
                </button>

              </div>

            </div>
          )}

      </div>
      </section>
    </div>
  );
}
