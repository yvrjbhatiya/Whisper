
import { useEffect, useState } from "react";
import { FiX, FiUser, FiSlash } from "react-icons/fi";
import { apiFetch } from "../lib/api";
import Avatar from "./Avatar";

function ProfileModal({ userId, token, cached, viewer, onViewerChange, onClose }) {
  const [profile, setProfile] = useState(cached || null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [blocking, setBlocking] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState("spam");
  const [reportDetails, setReportDetails] = useState("");
  const [reportBusy, setReportBusy] = useState(false);
  const [reportMessage, setReportMessage] = useState("");
  const isBlocked = (viewer?.blockedUsers || []).some((id) => String(id) === String(userId));

  const toggleBlock = async () => {
    setBlocking(true);
    try {
      const data = await apiFetch(`/api/users/blocked/${encodeURIComponent(userId)}`, { method: "POST", token });
      onViewerChange?.(data.user);
      if (data.blocked) onClose();
    } catch (e) {
      setError(e.message || "Couldn't update this privacy setting.");
    } finally { setBlocking(false); }
  };

  const submitReport = async (event) => {
    event.preventDefault();
    setReportBusy(true);
    setReportMessage("");
    try {
      await apiFetch(`/api/users/report/${encodeURIComponent(userId)}`, { method: "POST", token, body: { reason: reportReason, details: reportDetails } });
      setReportMessage("Report submitted. Blocking is a separate action.");
      setReportOpen(false);
      setReportDetails("");
    } catch (e) { setReportMessage(e.message || "Couldn't submit your report."); }
    finally { setReportBusy(false); }
  };

  useEffect(() => {
    let cancelled = false;

    setError("");

    apiFetch(`/api/users/profile/${encodeURIComponent(userId)}`, {
      token,
    })
      .then((data) => {
        if (!cancelled) {
          setProfile(data.profile);
        }
      })
      .catch((e) => {
        if (!cancelled) {
          setError(e.message || "Couldn't load this profile.");
        }
      });

    return () => {
      cancelled = true;
    };
  }, [userId, token, attempt]);

  // Close modal with Escape key
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "Escape") onClose();
    };

    window.addEventListener("keydown", onKey);

    return () => {
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/70 px-4 pt-[calc(var(--safe-top)+1.5rem)] pb-[calc(var(--safe-bottom)+1rem)] backdrop-blur-sm animate-fade sm:pt-10"
      onMouseDown={(e) =>
        e.target === e.currentTarget && onClose()
      }
      role="dialog"
      aria-modal="true"
      aria-label="User profile"
    >
      <div className="relative w-full max-w-md animate-pop overflow-hidden rounded-3xl border border-fog-300 bg-white shadow-2xl dark:border-white/10 dark:bg-coal-raised">

        {/* Close Button */}
        <button
          type="button"
          onClick={onClose}
          aria-label="Close profile"
          className="absolute right-4 top-4 z-10 grid h-9 w-9 place-items-center rounded-full bg-fog-100 text-ink-700 transition hover:bg-fog-200 hover:text-ink-950 dark:bg-white/10 dark:text-neutral-200 dark:hover:bg-white/15"
        >
          <FiX size={19} />
        </button>

        <div className="p-4">

          {profile ? (
            <>
              {/* Avatar + User Information */}
              <div className="flex items-center gap-5">

                {/* Avatar Left */}
                <Avatar
                  name={profile.username}
                  avatar={profile.avatar}
                  size={65}
                  className="shrink-0 ring-4 ring-fog-100 dark:ring-coal"
                />

                {/* Name + Username Right */}
                <div className="min-w-0 flex-1">
                  <h2 className="break-words font-display text-xl font-extrabold text-ink-900 dark:text-white capitalize leading-none tracking-tight">
                    {profile.displayName || profile.username}
                  </h2>

                  <p className="truncate text-sm font-semibold text-iris-600 dark:text-iris-300">
                    @{profile.username}
                  </p>
                </div>
              </div>

              {/* Divider */}
              <div className="my-4 border-t border-fog-200 dark:border-white/10" />

              {/* About Section */}
              <div>
                <div className="mb-3 flex items-center gap-2 align-center">
                  <FiUser
                    size={16}
                    className="text-iris-600 dark:text-iris-300"
                  />

                  <h3 className="text-xs font-bold uppercase tracking-wider text-ink-600 dark:text-neutral-300">
                    Bio
                  </h3>
                </div>

                <div className="min-h-12 rounded-2xl border border-fog-200 bg-fog-100 px-3 py-3 dark:border-white/10 dark:bg-coal-raised">
                  <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-ink-900 dark:text-neutral-100 italic">
                    {profile.bio || (
                      <span className="italic text-ink-600/70 dark:text-neutral-300/70">
                        No bio yet.
                      </span>
                    )}
                  </p>
                </div>
              </div>
              {String(viewer?.id) !== String(userId) && (
                <button type="button" disabled={blocking} onClick={toggleBlock} className={`mt-5 flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold transition disabled:opacity-50 ${isBlocked ? "bg-fog-100 text-ink-800 hover:bg-fog-200 dark:bg-white/10 dark:text-white" : "bg-red-500/10 text-red-600 hover:bg-red-500/15 dark:text-red-300"}`}>
                  <FiSlash size={16} /> {blocking ? "Updating…" : isBlocked ? "Unblock user" : "Block user"}
                </button>
              )}
              {String(viewer?.id) !== String(userId) && <>
                <button type="button" onClick={() => { setReportOpen((open) => !open); setReportMessage(""); }} className="mt-2 w-full rounded-xl px-4 py-3 text-sm font-semibold text-red-600 hover:bg-red-500/10 dark:text-red-300">{reportOpen ? "Cancel report" : "Report user"}</button>
                {reportOpen && <form onSubmit={submitReport} className="mt-2 space-y-3 rounded-xl border border-fog-200 p-3 dark:border-white/10"><label className="block text-sm font-semibold">Reason<select value={reportReason} onChange={(event) => setReportReason(event.target.value)} className="mt-1 block w-full rounded-lg border border-fog-200 bg-white p-2 dark:border-white/10 dark:bg-coal"><option value="spam">Spam</option><option value="harassment">Harassment</option><option value="impersonation">Impersonation</option><option value="other">Other</option></select></label><label className="block text-sm font-semibold">Details (optional)<textarea value={reportDetails} onChange={(event) => setReportDetails(event.target.value)} maxLength={500} rows={3} className="mt-1 block w-full rounded-lg border border-fog-200 bg-white p-2 dark:border-white/10 dark:bg-coal" /></label><p className="text-xs text-ink-600 dark:text-neutral-300">Your report includes the account and details you enter; messages are not attached automatically.</p><button disabled={reportBusy} className="rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{reportBusy ? "Sending…" : "Submit report"}</button></form>}
                {reportMessage && <p role="status" className="mt-2 text-sm text-ink-600 dark:text-neutral-300">{reportMessage}</p>}
              </>}
            </>
          ) : (
            /* Loading / Error State */
            <div className="flex min-h-48 flex-col items-center justify-center text-center">

              {error ? (
                <>
                  <div className="mb-3 grid h-12 w-12 place-items-center rounded-full bg-red-100 text-red-500 dark:bg-red-500/10 dark:text-red-400">
                    <FiX size={22} />
                  </div>

                  <p
                    role="alert"
                    className="text-sm font-semibold text-red-600 dark:text-red-400"
                  >
                    {error}
                  </p>

                  <button
                    type="button"
                    onClick={() => setAttempt((n) => n + 1)}
                    className="mt-5 rounded-xl bg-iris-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-iris-500 active:scale-95"
                  >
                    Try again
                  </button>
                </>
              ) : (
                <>
                  <div className="mb-4 h-9 w-9 animate-spin rounded-full border-4 border-fog-200 border-t-iris-600 dark:border-white/10 dark:border-t-iris-400" />

                  <p className="text-sm font-medium text-ink-600 dark:text-neutral-300">
                    Loading profile...
                  </p>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default ProfileModal;
