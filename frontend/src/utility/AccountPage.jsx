import { sendResetLink } from "../lib/accountPassword";
import Modal from "./Modal";
import { useState } from "react";
import { FiMail, FiKey, FiChevronRight, FiTrash2, FiLock, FiCheckCircle, FiShield } from "react-icons/fi";

import {
  EmailAuthProvider,
  reauthenticateWithCredential,
  reload,
  verifyBeforeUpdateEmail,
} from "firebase/auth";

import { firebaseAuth } from "../lib/firebaseAuth";
import { apiFetch } from "../lib/api";
import { clearCachedAttachments } from "../lib/attachmentCache";
import ChangePassword from "./ChangePassword";

const inputClass =
  "mt-1.5 block min-h-12 w-full min-w-0 rounded-xl border border-fog-300 bg-fog-50 px-3 py-2.5 text-base text-ink-900 outline-none transition focus:border-iris-500 focus:ring-2 focus:ring-iris-500/10 dark:border-white/15 dark:bg-coal dark:text-white";

const secondaryButton =
  "inline-flex min-h-12 w-full min-w-0 items-center justify-center gap-2 rounded-xl border border-iris-500/30 bg-iris-500/10 px-4 py-2.5 text-center text-sm font-semibold text-iris-600 transition hover:bg-iris-500/20 disabled:cursor-not-allowed disabled:opacity-50 dark:text-iris-300";

const primaryButton =
  "inline-flex min-h-12 w-full min-w-0 items-center justify-center gap-2 rounded-xl bg-iris-600 px-4 py-2.5 text-center text-sm font-semibold text-ink-950 transition hover:bg-iris-700 disabled:cursor-not-allowed disabled:opacity-50";

export default function AccountPage({ user, token, onSave, onLogout }) {
  const [recoveryOpen, setRecoveryOpen] = useState(false);
  const [recoverySent, setRecoverySent] = useState(false);
  const [recoveryError, setRecoveryError] = useState("");
  const recoveryEmail = firebaseAuth.currentUser?.email || "";
  const [open, setOpen] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [verificationSent, setVerificationSent] = useState(false);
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
    setVerificationSent(false);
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
          EmailAuthProvider.credential(account.email, deletePassword),
        );

        authToken = await account.getIdToken(true);
      }

      await apiFetch("/api/users/me", {
        method: "DELETE",
        token: authToken,
        body: account?.email ? {} : { password: deletePassword },
        timeout: 120000,
      });

      await clearCachedAttachments(user.id).catch(() => {});
      onLogout({ accountDeleted: true, accountId: user.id });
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
            : "Couldn't delete account. Check your connection.",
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
        "Sign out and sign in with your email before changing it.",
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
        EmailAuthProvider.credential(account.email, password),
      );

      await verifyBeforeUpdateEmail(account, email);

      setMessage(`Check ${email}, then tap “I've verified”.`);
      setVerificationSent(true);
    } catch (err) {
      const errors = {
        "auth/invalid-credential": "Current password is incorrect.",
        "auth/wrong-password": "Current password is incorrect.",
        "auth/email-already-in-use": "That email cannot be used.",
        "auth/too-many-requests": "Too many attempts. Please try again later.",
        "auth/requires-recent-login": "Please sign out and sign in again.",
      };

      setError(
        errors[err.code] ||
          (err.status
            ? err.message
            : "Couldn't send the verification email. Please try again."),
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
      return setError("Sign in again before checking verification.");
    }

    if (!expectedEmail) {
      return setError("Enter the new email address you verified.");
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

      onSave(data.user, { email: true });

      setMessage("Your email has been updated.");
      setNewEmail("");
      setPassword("");
      setOpen(false);
    } catch (err) {
      setError(
        err.status
          ? err.message
          : "Couldn't confirm the email change. Please try again.",
      );
    } finally {
      setBusy(false);
    }
  };

  const openRecovery = () => {
    setRecoveryError("");
    setRecoverySent(false);
    setRecoveryOpen(true);
  };

  const resetPassword = async () => {
    if (busy || recoverySent) return;
    setRecoveryError("");
    if (!recoveryEmail) {
      setRecoveryError("Sign in with your email first to use password recovery.");
      return;
    }
    setBusy(true);
    try {
      await sendResetLink(recoveryEmail);
      setRecoverySent(true);
    } catch (error) {
      setRecoveryError(error.code === "auth/too-many-requests"
        ? "Too many attempts. Please try again later."
        : "Couldn't send a password reset email. Please try again.");
    } finally {
      setBusy(false);
    }
  };
  const rowClass =
    "flex min-h-[64px] w-full items-center gap-3 px-4 py-3.5 text-left hover:bg-fog-50 dark:hover:bg-white/5 disabled:opacity-50";
  const cardClass =
    "overflow-hidden rounded-2xl border border-fog-200 bg-white divide-y divide-fog-200 dark:border-white/10 dark:bg-coal-raised dark:divide-white/10";
  const heading = "px-1 text-xs font-medium text-iris-600 dark:text-iris-300";
  const muted = "text-xs text-ink-500 dark:text-neutral-400";
  const locked = busy || deleting;
  return (
    <div className="min-w-0 space-y-6">
      <section className="space-y-2">
        <h3 className={heading}>Sign-in &amp; security</h3>
        <div className={cardClass}>
          <button
            type="button"
            className={rowClass}
            disabled={locked}
            onClick={toggleEmailChange}
          >
            <FiMail
              size={18}
              className="shrink-0 text-ink-500 dark:text-neutral-400"
            />
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium">Email address</span>
              <span className={`mt-0.5 block break-words [overflow-wrap:anywhere] ${muted}`}>
                {user.email || "No email available"}
              </span>
            </span>
            <FiChevronRight size={15} className="shrink-0 text-ink-400 dark:text-neutral-400" />
          </button>
          {user.email && <button type="button" className={rowClass} disabled={locked} onClick={() => setPasswordOpen(true)} aria-haspopup="dialog">
            <FiLock size={18} className="shrink-0 text-ink-500 dark:text-neutral-400" />
            <span className="min-w-0 flex-1"><span className="block text-sm font-medium">Change password</span><span className={muted}>Update your current password</span></span><FiChevronRight size={15} className="shrink-0 text-ink-400 dark:text-neutral-400" />
          </button>}

          <button
            type="button"
            className={rowClass}
            disabled={locked}
            onClick={openRecovery}
            aria-haspopup="dialog"
          >
            <FiKey
              size={18}
              className="shrink-0 text-ink-500 dark:text-neutral-400"
            />
            <span className="min-w-0 flex-1"><span className="block text-sm font-medium">Password recovery</span><span className={muted}>Reset using your registered email</span></span>
            <FiChevronRight size={15} className="shrink-0 text-ink-400 dark:text-neutral-400" />
          </button>
        </div>
        {!open && message && <p role="status" className={muted}>{message}</p>}
      </section>
      <section className="space-y-2">
        <h3 className={heading}>Account management</h3>
        <div className={cardClass}>
          <button
            type="button"
            className={rowClass}
            disabled={locked}
            onClick={() => setConfirmDelete(true)}
          >
            <FiTrash2 size={18} className="text-red-500" />
            <span className="min-w-0 flex-1"><span className="block text-sm font-medium text-red-500">Delete account</span><span className={muted}>Permanently remove your account</span></span>
            <FiChevronRight size={15} className="shrink-0 text-ink-400 dark:text-neutral-400" />
          </button>
        </div>
      </section>
      {open && (
        <Modal
          title={verificationSent ? "Verify your email" : "Change email"}
          subtitle={verificationSent ? "Step 2 of 2" : "Step 1 of 2"}
          onClose={() => {
            if (!busy) toggleEmailChange();
          }}
        >
          <div className="space-y-5">
            {!verificationSent && <>
            <label className="block text-sm">
              New email
              <input
                type="email"
                autoComplete="email"
                className={inputClass}
                value={newEmail}
                disabled={busy}
                onChange={(e) => setNewEmail(e.target.value)}
              />
            </label>
            <label className="block text-sm">
              Current password
              <input
                type="password"
                autoComplete="current-password"
                className={inputClass}
                value={password}
                disabled={busy}
                onChange={(e) => setPassword(e.target.value)}
              />
            </label>
            </>}
            {message && (
              <p role="status" className={muted}>
                {message}
              </p>
            )}
            {error && (
              <p role="alert" className="text-xs text-red-500">
                {error}
              </p>
            )}
            {!verificationSent ? <button type="button" className={primaryButton} disabled={busy} onClick={requestChange}>
              {busy ? "Please wait…" : "Send verification link"}
            </button> : <>
              <button type="button" className={primaryButton} disabled={busy} onClick={confirmChange}>{busy ? "Checking…" : "I've verified"}</button>
              <button type="button" className={secondaryButton} disabled={busy} onClick={() => { setVerificationSent(false); setMessage(""); setError(""); }}>Change email address</button>
            </>}
          </div>
        </Modal>
      )}
      {confirmDelete && (
        <Modal
          title="Delete account"
          onClose={() => {
            if (!deleting) cancelDelete();
          }}
        >
          <div className="space-y-5">
            <p className="text-sm text-red-500">
              Your account, direct chats and messages will be deleted for
              everyone. This also removes unsent messages on this device. This
              cannot be undone.
            </p>
            <label className="block text-sm">
              Current password
              <input
                type="password"
                autoComplete="current-password"
                className={inputClass}
                value={deletePassword}
                disabled={deleting}
                onChange={(e) => setDeletePassword(e.target.value)}
              />
            </label>
            {deleteError && (
              <p role="alert" className="text-xs text-red-500">
                {deleteError}
              </p>
            )}
            <button
              type="button"
              disabled={deleting}
              onClick={deleteAccount}
              className="min-h-12 w-full rounded-xl bg-red-600 text-sm font-semibold text-white disabled:opacity-50"
            >
              {deleting ? "Deleting…" : "Permanently delete account"}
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
        </Modal>
      )}
      {recoveryOpen && (
        <Modal title="Password recovery" onClose={() => {
          if (!busy) setRecoveryOpen(false);
        }}>
          <div className="min-w-0 space-y-5">
            <div className="flex flex-col items-center gap-3 text-center">
              <span className="grid h-14 w-14 place-items-center rounded-full bg-iris-500/10 text-iris-600 dark:text-iris-300">
                {recoverySent ? <FiCheckCircle size={26} /> : <FiKey size={26} />}
              </span>
              {recoverySent && <h3 className="text-base font-semibold">Check your email</h3>}
              <p className="text-sm leading-relaxed text-ink-500 dark:text-neutral-400">
                {recoverySent ? "Open the password reset link in your inbox to create a new password." : "We'll send a secure password reset link to your registered email address."}
              </p>
            </div>
            <div className="space-y-2 rounded-xl border border-fog-200 bg-fog-50 p-4 dark:border-white/10 dark:bg-coal">
              <p className={muted}>Registered email</p>
              <div className="flex items-center gap-3">
                <FiMail size={18} className="shrink-0 text-ink-500 dark:text-neutral-400" />
                <span className="min-w-0 break-words [overflow-wrap:anywhere] text-sm font-medium">{recoveryEmail || "No email available"}</span>
              </div>
            </div>
            {recoveryError && <p role="alert" className="text-xs text-red-500">{recoveryError}</p>}
            {recoverySent ? (
              <>
                <p role="status" className={`text-center ${muted}`}>Can't find the email? Check your spam or junk folder.</p>
                <button type="button" className={primaryButton} onClick={() => setRecoveryOpen(false)}>Done</button>
              </>
            ) : (
              <>
                <button type="button" className={primaryButton} disabled={busy || !recoveryEmail} onClick={resetPassword}>{busy ? "Sending…" : "Send reset link"}</button>
                <div className={`flex items-start justify-center gap-2 ${muted}`}>
                  <FiShield size={14} className="mt-0.5 shrink-0" />
                  <span>Your password won't change until you reset it.</span>
                </div>
              </>
            )}
          </div>
        </Modal>
      )}
      {passwordOpen && <ChangePassword onClose={() => setPasswordOpen(false)} />}
    </div>
  );
}
