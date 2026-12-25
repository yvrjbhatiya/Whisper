import { useEffect, useRef, useState } from "react";
import { FiMessageCircle } from "react-icons/fi";
import { apiFetch } from "../lib/api";
import Avatar from "./Avatar";
import Modal, { fieldClass, primaryBtn, ghostBtn } from "./Modal";

const labels = { new: "Send request", incoming: "View request", outgoing: "View sent request", accepted: "Open chat", unavailable: "Request unavailable" };

export default function DirectMessageModal({ token, initialUsername = "", initialResult = null, onStart, onClose }) {
  const [username, setUsername] = useState(initialUsername);
  const [result, setResult] = useState(initialResult);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const sequence = useRef(0);
  useEffect(() => () => { sequence.current++; }, []);
  useEffect(() => {
    const name = initialUsername.trim().replace(/^@/, "").toLowerCase();
    if (initialResult || !/^[a-z0-9_]{3,24}$/.test(name)) return undefined;
    const sequenceRef = sequence;
    const request = ++sequence.current;
    setBusy(true);
    apiFetch(`/api/users/lookup?username=${encodeURIComponent(name)}`, { token })
      .then((data) => { if (request === sequence.current) setResult(data); })
      .catch((err) => { if (request === sequence.current) setError(err.message || "Couldn't find this user."); })
      .finally(() => { if (request === sequence.current) setBusy(false); });
    return () => { sequenceRef.current++; };
  }, [initialUsername, initialResult, token]);

  const findUser = async () => {
    const name = username.trim().replace(/^@/, "").toLowerCase();
    if (!/^[a-z0-9_]{3,24}$/.test(name)) { setError("Enter a complete username: 3–24 letters, numbers or underscores."); return; }
    const request = ++sequence.current;
    setBusy(true);
    setError("");
    setResult(null);
    try {
      const data = await apiFetch(`/api/users/lookup?username=${encodeURIComponent(name)}`, { token });
      if (request === sequence.current) setResult(data);
    } catch (err) { if (request === sequence.current) setError(err.message || "Couldn't find this user."); }
    finally { if (request === sequence.current) setBusy(false); }
  };

  return <Modal icon={FiMessageCircle} title="New message" subtitle="Find someone by username." onClose={busy ? () => {} : onClose}>
    <form onSubmit={async (event) => {
      event.preventDefault();
      if (busy) return;
      if (!result) { await findUser(); return; }
      setBusy(true);
      try { await onStart(result.user.username, result.user.id); }
      finally { setBusy(false); }
    }} className="space-y-4">
      <div className="space-y-2">
        <label className="block text-sm font-semibold" htmlFor="new-chat-username">Username</label>
        <input id="new-chat-username" autoFocus disabled={busy} autoCapitalize="none" autoCorrect="off" spellCheck={false} value={username} onChange={(event) => { sequence.current++; setUsername(event.target.value); setResult(null); setError(""); }} maxLength={25} placeholder="e.g. aman" className={fieldClass} />
      </div>
      {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      {busy && <p role="status" className="text-sm text-ink-500 dark:text-neutral-400">Please wait…</p>}
      {result && <div className="flex items-center gap-3 rounded-xl border border-fog-200 bg-fog-50 p-3 dark:border-white/10 dark:bg-white/5">
        <Avatar avatar={result.user.avatar} size={48} />
        <div className="min-w-0"><p className="truncate text-sm font-semibold">{result.user.displayName}</p><p className="truncate text-xs text-ink-500 dark:text-neutral-400">@{result.user.username}</p><p className="mt-1 text-xs text-ink-500 dark:text-neutral-400">{result.status === "new" ? "They can accept or decline." : result.status === "incoming" ? "They sent you a request." : result.status === "outgoing" ? "Request pending." : result.status === "accepted" ? "Chat already exists." : "Request unavailable."}</p></div>
      </div>}
      <div className="flex gap-2 border-t border-fog-200 pt-4 dark:border-white/10"><button type="button" disabled={busy} onClick={onClose} className={`${ghostBtn} min-h-11 flex-1 px-4 text-sm disabled:opacity-50`}>Cancel</button><button type="submit" disabled={busy || !username.trim() || result?.status === "unavailable"} className={`${primaryBtn} min-h-11 flex-[2] px-4 text-sm`}>{result ? labels[result.status] || "Continue" : "Find user"}</button></div>
    </form>
  </Modal>;
}
