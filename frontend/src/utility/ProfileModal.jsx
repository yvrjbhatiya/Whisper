
import { useEffect, useState } from "react";
import { FiX, FiSlash, FiTrash2 } from "react-icons/fi";
import { apiFetch } from "../lib/api";
import Avatar from "./Avatar";

function ProfileModal({
  userId,
  token,
  cached,
  viewer,
  onViewerChange,
  onDeleteHistory,
  onClose,
}) {
  const [profile, setProfile] = useState(cached || null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [blocking, setBlocking] = useState(false);

  const isBlocked = (viewer?.blockedUsers || []).some(
    (id) => String(id) === String(userId)
  );

  const canBlock =
    profile &&
    !profile.isDeleted &&
    String(viewer?.id) !== String(userId);

  useEffect(() => {
    if (cached?.isDeleted) {
      setProfile(cached);
    }
  }, [cached]);

  // Block / Unblock user
  const toggleBlock = async () => {
    if (blocking) return;

    setBlocking(true);
    setError("");

    try {
      const data = await apiFetch(
        `/api/users/blocked/${encodeURIComponent(userId)}`,
        {
          method: "POST",
          token,
        }
      );

      onViewerChange?.(data.user);

      if (data.blocked) {
        onClose();
      }
    } catch (e) {
      setError(
        e.message || "Couldn't update this privacy setting."
      );
    } finally {
      setBlocking(false);
    }
  };

  // Fetch user profile
  useEffect(() => {
    let cancelled = false;

    setError("");
    setProfile(cached || null);

    apiFetch(
      `/api/users/profile/${encodeURIComponent(userId)}`,
      { token }
    )
      .then((data) => {
        if (!cancelled) {
          setProfile(data.profile);
        }
      })
      .catch((e) => {
        if (!cancelled) {
          setError(
            e.message || "Couldn't load this profile."
          );
        }
      });

    return () => {
      cancelled = true;
    };
  }, [userId, token, attempt, cached]);

  // Close modal with Escape key
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "Escape") {
        onClose();
      }
    };

    window.addEventListener("keydown", onKey);

    return () => {
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="User profile"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
      className="
        fixed inset-0 z-50
        flex items-center justify-center
        overflow-y-auto
        bg-black/60 backdrop-blur-sm
        px-4
        pt-[calc(var(--safe-top,0px)+1rem)]
        pb-[calc(var(--safe-bottom,0px)+1rem)]
        animate-fade
      "
    >
      <div
        className="
          relative w-full max-w-sm
          max-h-full overflow-y-auto
          scroll-thin animate-pop
          rounded-2xl
          border border-fog-200
          bg-white p-4
          text-ink-900 shadow-2xl
          dark:border-white/10
          dark:bg-coal-raised dark:text-white
          sm:rounded-3xl sm:p-5
        "
      >
        {profile ? (
          <div className="space-y-4">

            {/* Profile Identity */}
            <div className="flex items-center gap-3 sm:gap-4">

              {/* Avatar */}
              <div
                className="
                  flex h-[62px] w-[62px] shrink-0
                  items-center justify-center
                  overflow-hidden rounded-2xl
                  bg-fog-100
                  dark:bg-white/5
                  sm:h-20 sm:w-20
                "
              >
                <Avatar
                  name={profile.username}
                  avatar={profile.avatar}
                  size={80}
                  className="!h-full !w-full !rounded-2xl"
                />
              </div>

              {/* Name and Username */}
              <div className="min-w-0 flex-1 space-y-.5">
                <h2
                  className="
                    break-words font-display
                    text-xl font-bold
                    leading-tight tracking-tight
                    text-ink-900 dark:text-white
                    sm:text-2xl
                  "
                >
                  {profile.displayName ||
                    profile.username ||
                    "Unknown user"}
                </h2>

                {profile.username && (
                  <p
                    className="
                      break-all text-sm font-medium
                      text-iris-600 dark:text-iris-300
                    "
                  >
                    @{profile.username}
                  </p>
                )}
              </div>

              {/* Close Button */}
              <button
                type="button"
                onClick={onClose}
                aria-label="Close profile"
                title="Close"
                className="
                  grid h-9 w-9 shrink-0
                  place-items-center rounded-xl
                  bg-fog-100 text-ink-500
                  transition
                  hover:bg-fog-200 hover:text-ink-900
                  active:scale-95
                  dark:bg-white/5
                  dark:text-neutral-400
                  dark:hover:bg-white/10
                  dark:hover:text-white
                  sm:h-10 sm:w-10
                "
              >
                <FiX size={19} />
              </button>
            </div>

            {/* About Me */}
            <div
              className="
                space-y-1.5 rounded-xl
                bg-fog-50 p-3
                dark:bg-white/[0.04]
                sm:rounded-2xl sm:p-4
              "
            >
              <h3
                className="
                  text-xs font-semibold
                  text-ink-500
                  dark:text-neutral-400
                "
              >
                Bio
              </h3>

              <p
                className={`
                  whitespace-pre-wrap break-words
                  text-sm leading-relaxed
                  ${
                    profile.bio?.trim()
                      ? "text-ink-800 dark:text-neutral-200"
                      : "text-ink-400 dark:text-neutral-500"
                  }
                `}
              >
                {profile.bio?.trim() || "No bio added yet."}
              </p>
            </div>

            {/* Error Message */}
            {error && (
              <p
                role="alert"
                className="
                  rounded-xl bg-red-500/5
                  px-3 py-2 text-xs
                  text-red-600 dark:text-red-400
                "
              >
                {error}
              </p>
            )}

            <div className="grid grid-cols-1 gap-2 min-[380px]:grid-cols-2">
            {/* Block / Unblock User */}
            {canBlock && (
              <button
                type="button"
                disabled={blocking}
                onClick={toggleBlock}
                className={`
                  flex min-h-11 w-full
                  items-center justify-center gap-2
                  rounded-xl px-4 py-3
                  text-sm font-semibold
                  transition active:scale-[0.98]
                  disabled:cursor-not-allowed
                  disabled:opacity-50
                  ${
                    isBlocked
                      ? `
                        bg-fog-100 text-ink-700
                        hover:bg-fog-200
                        dark:bg-white/5
                        dark:text-neutral-200
                        dark:hover:bg-white/10
                      `
                      : `
                        bg-red-500/[0.07] text-red-600
                        hover:bg-red-500/[0.12]
                        dark:bg-red-500/10
                        dark:text-red-400
                        dark:hover:bg-red-500/15
                      `
                  }
                `}
              >
                {blocking ? (
                  <span
                    className="
                      h-4 w-4 animate-spin
                      rounded-full border-2
                      border-current border-t-transparent
                    "
                  />
                ) : (
                  <FiSlash size={16} />
                )}

                {blocking
                  ? "Updating..."
                  : isBlocked
                    ? "Unblock user"
                    : "Block user"}
              </button>
            )}
            {onDeleteHistory && viewer?.id && String(viewer.id) !== String(userId) && (
              <button type="button" onClick={() => onDeleteHistory(userId)} className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-red-500/30 px-4 py-3 text-sm font-semibold text-red-600 transition hover:bg-red-500/10 dark:text-red-400">
                <FiTrash2 size={16} /> Delete history
              </button>
            )}
            </div>
          </div>
        ) : (
          <>
            {/* Close Button for Loading / Error */}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close profile"
              className="
                absolute right-4 top-4
                grid h-9 w-9 place-items-center
                rounded-xl bg-fog-100
                text-ink-500 transition
                hover:bg-fog-200
                dark:bg-white/5
                dark:text-neutral-400
                dark:hover:bg-white/10
              "
            >
              <FiX size={19} />
            </button>

            {/* Loading / Error State */}
            <div
              className="
                flex min-h-52 flex-col
                items-center justify-center
                px-3 py-6 text-center
              "
            >
              {error ? (
                <>
                  <div
                    className="
                      mb-3 grid h-12 w-12
                      place-items-center rounded-2xl
                      bg-red-500/10 text-red-500
                    "
                  >
                    <FiX size={22} />
                  </div>

                  <p
                    role="alert"
                    className="
                      text-sm font-medium
                      text-ink-600
                      dark:text-neutral-300
                    "
                  >
                    {error}
                  </p>

                  <button
                    type="button"
                    onClick={() => setAttempt((n) => n + 1)}
                    className="
                      mt-4 rounded-xl
                      bg-iris-600 px-5 py-2.5
                      text-sm font-semibold text-white
                      transition hover:bg-iris-500
                      active:scale-95
                    "
                  >
                    Try again
                  </button>
                </>
              ) : (
                <>
                  <div
                    className="
                      mb-3 h-8 w-8 animate-spin
                      rounded-full border-[3px]
                      border-fog-200 border-t-iris-600
                      dark:border-white/10
                      dark:border-t-iris-400
                    "
                  />

                  <p
                    role="status"
                    className="
                      text-sm font-medium
                      text-ink-500
                      dark:text-neutral-400
                    "
                  >
                    Loading profile...
                  </p>
                </>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export default ProfileModal;
