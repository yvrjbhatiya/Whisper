import { useState } from "react";
import { EmailAuthProvider, reauthenticateWithCredential, reload, verifyBeforeUpdateEmail } from "firebase/auth";
import { firebaseAuth } from "../lib/firebaseAuth";
import { apiFetch } from "../lib/api";

const inputClass = "mt-1 w-full rounded-xl border border-fog-300 bg-white px-3 py-2.5 text-base text-ink-900 outline-none focus:border-iris-500 dark:border-white/15 dark:bg-coal-raised dark:text-white";

export default function AccountPage({ user, token, onSave, onLogout }) {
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

  const deleteAccount = async () => {
    setDeleteError("");
    if (!deletePassword) return setDeleteError("Enter your current password.");
    setDeleting(true);
    try {
      const account = firebaseAuth.currentUser;
      let authToken = token;
      if (account?.email) {
        await reauthenticateWithCredential(account, EmailAuthProvider.credential(account.email, deletePassword));
        authToken = await account.getIdToken(true);
      }
      await apiFetch("/api/users/me", { method: "DELETE", token: authToken, body: account?.email ? {} : { password: deletePassword }, timeout: 120000 });
      onLogout();
    } catch (err) {
      const credentialError = ["auth/invalid-credential", "auth/wrong-password", "auth/invalid-login-credentials"].includes(err.code);
      setDeleteError(credentialError ? "Current password is incorrect." : (err.status ? err.message : "Couldn't delete your account. Please check your connection and try again."));
    } finally { setDeletePassword(""); setDeleting(false); }
  };

  const requestChange = async () => {
    const email = newEmail.trim().toLowerCase();
    setError(""); setMessage("");
    if (!/^\S+@\S+\.\S+$/.test(email) || email.length > 254) return setError("Enter a valid new email address.");
    const account = firebaseAuth.currentUser;
    if (!account?.email) return setError("Sign out and sign in with your email before changing it.");
    if (email === account.email.toLowerCase()) return setError("Enter a different email address.");
    if (!password) return setError("Enter your current password.");
    setBusy(true);
    try {
      await apiFetch("/api/users/me/prepare-email-change", { method: "POST", token, body: { email } });
      await reauthenticateWithCredential(account, EmailAuthProvider.credential(account.email, password));
      await verifyBeforeUpdateEmail(account, email);
      setMessage(`Verification link sent to ${email}. Open it, then return here and tap “I've verified”.`);
    } catch (err) {
      const errors = { "auth/invalid-credential": "Current password is incorrect.", "auth/wrong-password": "Current password is incorrect.", "auth/email-already-in-use": "That email cannot be used.", "auth/too-many-requests": "Too many attempts. Please try again later.", "auth/requires-recent-login": "Please sign out and sign in again." };
      setError(errors[err.code] || (err.status ? err.message : "Couldn't send the verification email. Please try again."));
    } finally { setPassword(""); setBusy(false); }
  };

  const confirmChange = async () => {
    setError("");
    const account = firebaseAuth.currentUser;
    const expectedEmail = newEmail.trim().toLowerCase();
    if (!account) return setError("Sign in again before checking verification.");
    if (!expectedEmail) return setError("Enter the new email address you verified.");
    setBusy(true);
    try {
      await reload(account);
      const freshToken = await account.getIdToken(true);
      const data = await apiFetch("/api/users/me/sync-email", { method: "POST", token: freshToken, body: { expectedEmail } });
      onSave(data.user);
      setMessage("Your email has been updated.");
      setNewEmail(""); setPassword("");
    } catch (err) { setError(err.status ? err.message : "Couldn't confirm the email change. Please try again."); }
    finally { setBusy(false); }
  };

  return <div className="space-y-4">
    <div><h2 className="font-semibold">Email</h2><p className="mt-1 break-all text-sm text-ink-600 dark:text-neutral-300">{user.email || "No email available"}</p></div>
    <button type="button" onClick={() => { setOpen((value) => !value); setError(""); setMessage(""); setPassword(""); }} aria-expanded={open} className="text-sm font-semibold text-iris-600 dark:text-iris-300">{open ? "Cancel email change" : "Change email"}</button>
    {open && <div className="space-y-3 rounded-xl border border-fog-200 p-3 dark:border-white/10">
      <p className="text-xs text-ink-600 dark:text-neutral-300">Verify your new email before it replaces your current sign-in address.</p>
      <label className="block text-sm font-semibold">New email<input type="email" autoComplete="email" value={newEmail} onChange={(event) => setNewEmail(event.target.value)} className={inputClass} /></label>
      <label className="block text-sm font-semibold">Current password<input type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} className={inputClass} /></label>
      <div className="flex flex-wrap gap-2"><button type="button" disabled={busy} onClick={requestChange} className="rounded-lg bg-iris-600 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">{busy ? "Please wait…" : "Send verification link"}</button><button type="button" disabled={busy} onClick={confirmChange} className="rounded-lg border border-fog-300 px-3 py-2 text-sm font-semibold disabled:opacity-50 dark:border-white/15">I've verified</button></div>
      {message && <p role="status" className="text-xs text-ink-600 dark:text-neutral-300">{message}</p>}{error && <p role="alert" className="text-xs text-red-600 dark:text-red-400">{error}</p>}
    </div>}
    <hr className="border-fog-200 dark:border-white/10" />
    {!confirmDelete ? <button type="button" onClick={() => setConfirmDelete(true)} className="text-sm font-semibold text-red-600 dark:text-red-400">Delete account</button> :
      <div className="space-y-3 rounded-xl border border-red-300 p-4 dark:border-red-500/40">
        <h3 className="font-semibold">Are you sure?</h3>
        <p className="text-sm text-ink-600 dark:text-neutral-300">This permanently deletes your account and messages for everyone. Other people will see “Account deleted”. This cannot be undone.</p>
        <label className="block text-sm font-semibold">Current password<input type="password" autoComplete="current-password" value={deletePassword} onChange={(event) => setDeletePassword(event.target.value)} className={inputClass} /></label>
        {deleteError && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{deleteError}</p>}
        <div className="flex flex-wrap gap-2"><button type="button" disabled={deleting} onClick={deleteAccount} className="rounded-lg bg-red-600 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">{deleting ? "Deleting…" : "Proceed and delete"}</button><button type="button" disabled={deleting} onClick={() => { setConfirmDelete(false); setDeletePassword(""); setDeleteError(""); }} className="rounded-lg border border-fog-300 px-3 py-2 text-sm font-semibold disabled:opacity-50 dark:border-white/15">Cancel</button></div>
      </div>}
  </div>;
}
