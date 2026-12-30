import { useState } from "react";
import { FiEye, FiEyeOff } from "react-icons/fi";
import { signInWithEmailAndPassword, updatePassword } from "firebase/auth";
import { firebaseAuth } from "../lib/firebaseAuth";
import { apiFetch } from "../lib/api";
import { confirmPassword, passwordIsLongEnough, validateNewPassword } from "../lib/accountPassword";
import Modal, { fieldClass, primaryBtn } from "./Modal";

export default function ChangePassword({ onClose }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState("");
  const [success, setSuccess] = useState(false);
  const valid = Boolean(current && passwordIsLongEnough(next) && next === confirmation && next !== current);

  const change = async (event) => {
    event.preventDefault();
    if (busy || success || !valid) return;
    setResult("");
    setBusy(true);
    let changed = false;
    try {
      await validateNewPassword(next);
      const account = await confirmPassword(current);
      const email = account.email;
      await updatePassword(account, next);
      changed = true;
      if (firebaseAuth.currentUser !== account) throw new Error("Sign in again with your new password.");
      const fresh = await signInWithEmailAndPassword(firebaseAuth, email, next);
      await apiFetch("/api/users/devices/others", { method: "DELETE", token: await fresh.user.getIdToken() });
      setSuccess(true);
      setResult("Password changed. Other devices were logged out.");
    } catch (error) {
      if (changed) {
        setSuccess(true);
        setResult("Password changed. Sign in with the new password and check Devices to confirm other sessions are closed.");
      } else if (["auth/invalid-credential", "auth/wrong-password"].includes(error.code)) {
        setResult("Current password is incorrect.");
      } else {
        setResult(error.code?.startsWith("auth/") ? "Couldn't change password. Check the password requirements and try again." : error.message || "Couldn't change password.");
      }
    } finally {
      setCurrent(""); setNext(""); setConfirmation(""); setBusy(false); setShow(false);
    }
  };

  return (
    <Modal title="Change password" subtitle="Update your password to secure your account." onClose={() => { if (!busy) onClose(); }}>
      {success ? (
        <div className="space-y-4">
          <p role="status" className="text-sm leading-relaxed text-ink-600 dark:text-neutral-300">{result}</p>
          <button type="button" className={`${primaryBtn} w-full`} onClick={onClose}>Done</button>
        </div>
      ) : (
        <form className="min-w-0 space-y-4" onSubmit={change}>
          {[["Current password", current, setCurrent, "current-password"], ["New password", next, setNext, "new-password"], ["Confirm new password", confirmation, setConfirmation, "new-password"]].map(([label, value, setter, autoComplete]) => (
            <label key={label} className="block space-y-1.5">
              <span className="text-sm font-medium">{label}</span>
              <input className={fieldClass} type={show ? "text" : "password"} placeholder={`Enter ${label.toLowerCase()}`} autoComplete={autoComplete} required disabled={busy} value={value} onChange={(event) => { setter(event.target.value); setResult(""); }} />
            </label>
          ))}
          <p aria-live="polite" className="text-xs text-ink-500 dark:text-neutral-400">{next && passwordIsLongEnough(next) ? "Minimum length met." : "Use at least 8 characters."}</p>
          {confirmation && next !== confirmation && <p className="text-xs text-red-500">Passwords do not match.</p>}
          {next && next === current && <p className="text-xs text-red-500">Choose a different password.</p>}
          <button type="button" disabled={busy} aria-pressed={show} onClick={() => setShow(value => !value)} className="flex items-center gap-2 text-xs font-medium text-iris-600 dark:text-iris-300">
            {show ? <FiEyeOff size={16} /> : <FiEye size={16} />}{show ? "Hide passwords" : "Show passwords"}
          </button>
          {result && <p role="alert" className="text-xs leading-relaxed text-red-500">{result}</p>}
          <button type="submit" disabled={busy || !valid} className={`${primaryBtn} w-full`}>{busy ? "Updating…" : "Update password"}</button>
          <p className="text-center text-xs leading-relaxed text-ink-500 dark:text-neutral-400">Changing your password will attempt to log out all other devices.</p>
        </form>
      )}
    </Modal>
  );
}
