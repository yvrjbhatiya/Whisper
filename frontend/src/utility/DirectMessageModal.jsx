import { useEffect, useRef, useState } from "react";
import { apiFetch } from "../lib/api";
import Avatar from "./Avatar";
import Modal, { fieldClass, primaryBtn, ghostBtn } from "./Modal";

const labels = { new: "Send request", incoming: "View request", outgoing: "View sent request", accepted: "Open chat", unavailable: "Request unavailable" };

export default function DirectMessageModal({ token, initialUsername = "", onStart, onClose }) {
  const [username, setUsername] = useState(initialUsername);
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const sequence = useRef(0);
  useEffect(() => () => { sequence.current++; }, []);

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

  return <Modal title="New chat" subtitle="Enter the exact Whisper username to find someone." onClose={busy ? () => {} : onClose}>
    <form onSubmit={async (event) => {
      event.preventDefault();
      if (busy) return;
      if (!result) { await findUser(); return; }
      setBusy(true);
      try { await onStart(result.user.username, result.user.id); }
      finally { setBusy(false); }
    }} className="space-y-4">
      <label className="block text-sm font-semibold" htmlFor="new-chat-username">Username</label>
      <input id="new-chat-username" autoFocus disabled={busy} autoCapitalize="none" autoCorrect="off" spellCheck={false} value={username} onChange={(event) => { sequence.current++; setUsername(event.target.value); setResult(null); setError(""); }} maxLength={25} placeholder="e.g. aman" className={fieldClass} />
      {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      {busy && <p role="status" className="text-sm text-ink-500 dark:text-neutral-400">Please wait…</p>}
      {result && <div className="flex items-center gap-3 rounded-xl border border-fog-200 bg-fog-50 p-3 dark:border-white/10 dark:bg-white/5">
        <Avatar avatar={result.user.avatar} size={48} />
        <div className="min-w-0"><p className="truncate text-sm font-semibold">{result.user.displayName}</p><p className="truncate text-xs text-ink-500 dark:text-neutral-400">@{result.user.username}</p><p className="mt-1 text-xs text-ink-500 dark:text-neutral-400">{result.status === "new" ? "They can accept or decline your request." : result.status === "incoming" ? "They have already sent you a request." : result.status === "outgoing" ? "Your request is waiting for their response." : result.status === "accepted" ? "You already have a chat with this person." : "A request cannot be sent right now."}</p></div>
      </div>}
      <div className="flex justify-end gap-2 pt-1"><button type="button" disabled={busy} onClick={onClose} className={`${ghostBtn} px-3 py-2 text-sm disabled:opacity-50`}>Cancel</button><button type="submit" disabled={busy || !username.trim() || result?.status === "unavailable"} className={`${primaryBtn} px-4 py-2 text-sm`}>{result ? labels[result.status] || "Continue" : "Find user"}</button></div>
    </form>
  </Modal>;
}
