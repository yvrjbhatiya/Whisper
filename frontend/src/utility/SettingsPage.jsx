import { useEffect, useState } from "react";
import { Capacitor } from "@capacitor/core";
import {
  FiUser,
  FiBell,
  FiShield,
  FiInfo,
  FiLogOut,
  FiChevronRight,
  FiSun,
  FiCheck,
  FiHelpCircle,
  FiKey,
} from "react-icons/fi";
import Avatar from "./Avatar";
import AccountPage from "./AccountPage";
import { AVATARS } from "../lib/avatars";
import { apiFetch } from "../lib/api";
import { getAndroidVersion } from "../lib/appUpdater";
import { notify } from "../lib/notify";
import { firebaseAuth } from "../lib/firebaseAuth";
import { sendPasswordResetEmail } from "firebase/auth";

const helpTopics = [
  [
    "How do I send a direct message?",
    "Open the sidebar, choose New message, enter the person's username, and start the conversation. Type your message and tap Send.",
  ],
  [
    "How do I create or join a room?",
    "Open the sidebar and choose Public room or Private room to create one. To join a private room, choose Join with ID and enter its room ID and password.",
  ],
  [
    "How do I send a voice message or file?",
    "Open a chat. Hold the microphone to record and release to send. Use the paperclip to choose a photo, PDF, or text file up to 3 MB.",
  ],
  [
    "How do I reply, react, or search?",
    "Tap a message for reply and reaction options. Use Search this chat to find messages already loaded in the conversation. Use the sidebar search to find a conversation.",
  ],
  [
    "How do I clear chat history?",
    "Press and hold a conversation in the home screen or sidebar, then confirm Clear history. This clears it for you; other members retain their messages.",
  ],
  [
    "How do I reset my password?",
    "On the sign-in screen, tap Forgot password, enter the email linked to your Firebase account, and follow the reset link in your email.",
  ],
  [
    "How do I block someone?",
    "Open their profile and tap Block user. You can manage blocked accounts in Settings → Privacy. Blocking does not hide messages in shared rooms.",
  ],
];

export default function SettingsPage({
  user,
  token,
  onSave,
  onProfile,
  onLogout,
  isDarkTheme,
  toggleTheme,
  onCheckUpdate,
  section,
  setSection,
}) {
  const [busy, setBusy] = useState(false);
  const [showAvatars, setShowAvatars] = useState(false);
  const [blockedProfiles, setBlockedProfiles] = useState([]);
  const [blockedError, setBlockedError] = useState("");
  const [version, setVersion] = useState(null);
  const [updateStatus, setUpdateStatus] = useState("");
  const blockedIds = (user.blockedUsers || []).map(String).join(",");
  const settings = {
    enabled: user.notificationSettings?.enabled !== false,
    direct: user.notificationSettings?.direct !== false,
    rooms: user.notificationSettings?.rooms !== false,
  };
  const appVersion =
    Capacitor.getPlatform() === "android"
      ? version?.versionName
      : import.meta.env.VITE_APP_VERSION || "1.8.0";

  useEffect(() => {
    if (section !== "privacy" || !blockedIds) return undefined;
    let cancelled = false;
    setBlockedError("");
    apiFetch(`/api/users/profiles?ids=${encodeURIComponent(blockedIds)}`, {
      token,
    })
      .then((data) => {
        if (!cancelled) setBlockedProfiles(data.profiles || []);
      })
      .catch(() => {
        if (!cancelled)
          setBlockedError(
            "Could not load blocked users. Please reopen Privacy to try again.",
          );
      });
    return () => {
      cancelled = true;
    };
  }, [section, token, blockedIds]);

  useEffect(() => {
    if (section !== "info") return;
    getAndroidVersion()
      .then(setVersion)
      .catch(() => setVersion(null));
  }, [section]);

  const save = async (body, success) => {
    setBusy(true);
    try {
      const data = await apiFetch("/api/users/me", {
        method: "PATCH",
        token,
        body,
      });
      onSave(data.user);
      if (success) notify.success(success);
      return true;
    } catch (error) {
      notify.fail(error, "Couldn't save your changes.");
      return false;
    } finally {
      setBusy(false);
    }
  };
  const unblock = async (id) => {
    setBusy(true);
    try {
      const data = await apiFetch(
        `/api/users/blocked/${encodeURIComponent(id)}`,
        { method: "POST", token },
      );
      onSave(data.user);
      notify.success("User unblocked.");
    } catch (error) {
      notify.fail(error, "Couldn't unblock this user.");
    } finally {
      setBusy(false);
    }
  };
  const checkUpdate = async () => {
    setBusy(true);
    setUpdateStatus("");
    try {
      setUpdateStatus(
        (await onCheckUpdate())
          ? "Update available."
          : "You're using the latest available version.",
      );
    } catch {
      setUpdateStatus("Couldn't check for updates. Please try again.");
    } finally {
      setBusy(false);
    }
  };
  const resetPassword = async () => {
    const email = firebaseAuth.currentUser?.email;
    if (!email)
      return notify.error(
        "Sign in with your email first to use password recovery.",
      );
    setBusy(true);
    try {
      await sendPasswordResetEmail(firebaseAuth, email);
      notify.success("Check your email for a password reset link.");
    } catch (error) {
      notify.fail(error, "Couldn't send a password reset email.");
    } finally {
      setBusy(false);
    }
  };
  const row = (Icon, label, action) => (
    <button
      type="button"
      onClick={action}
      className="flex w-full items-center gap-4 rounded-xl px-4 py-4 text-left font-semibold transition hover:bg-fog-100 dark:hover:bg-white/10"
    >
      <Icon size={20} className="text-iris-500" />
      <span className="flex-1">{label}</span>
      <FiChevronRight />
    </button>
  );

  return (
    <div className="scroll-thin flex-1 overflow-y-auto bg-fog-50 p-4 text-ink-900 dark:bg-coal dark:text-white sm:p-8">
      <div className="mx-auto max-w-xl space-y-4">
        {!section ? (
          <>
            <div className="pt-2 pb-2 py-6 text-center">
              <button
                type="button"
                onClick={() => setShowAvatars((shown) => !shown)}
                aria-expanded={showAvatars}
                aria-label="Choose avatar"
                className="inline-block rounded-full"
              >
                <Avatar avatar={user.avatar} size={88} />
              </button>
              <h2 className="mt-3 text-xl font-bold">
                {user.displayName || user.username}
              </h2>
              <p className="text-sm text-iris-600 dark:text-iris-300">
                @{user.username}
              </p>
              {showAvatars && (
                <div className="mt-5 rounded-2xl border border-fog-200 bg-white p-4 text-left dark:border-white/10 dark:bg-coal-raised">
                  <div className="mb-3 flex items-center justify-between">
                    <h3 className="font-semibold">Choose your avatar</h3>
                    <button
                      type="button"
                      onClick={() => setShowAvatars(false)}
                      className="text-sm text-iris-600 dark:text-iris-300"
                    >
                      Close
                    </button>
                  </div>
                  <div className="grid grid-cols-4 gap-3 sm:grid-cols-6">
                    {AVATARS.map((avatar) => (
                      <button
                        key={avatar.id}
                        type="button"
                        disabled={busy}
                        onClick={async () => {
                          if (
                            await save({ avatar: avatar.id }, "Avatar updated.")
                          )
                            setShowAvatars(false);
                        }}
                        aria-label={`Choose ${avatar.label}`}
                        aria-pressed={user.avatar === avatar.id}
                        className={`relative mx-auto rounded-full p-1 ${user.avatar === avatar.id ? "bg-iris-500" : "hover:bg-fog-200 dark:hover:bg-white/10"}`}
                      >
                        <Avatar avatar={avatar.id} size={48} />
                        {user.avatar === avatar.id && (
                          <span className="absolute bottom-0 right-0 rounded-full bg-iris-600 p-1 text-white">
                            <FiCheck size={12} />
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
            <div className="rounded-2xl border border-fog-200 bg-white p-2 dark:border-white/10 dark:bg-coal-raised">
              {row(FiUser, "Profile", onProfile)}
              {row(FiKey, "Account", () => setSection("account"))}
              {row(FiBell, "Notifications", () => setSection("notifications"))}
              {row(FiShield, "Privacy", () => setSection("privacy"))}
              {row(FiSun, "Appearance", () => setSection("appearance"))}
              {row(FiHelpCircle, "Help center", () => setSection("help"))}
              {row(FiInfo, "App info", () => setSection("info"))}
              <button
                type="button"
                onClick={onLogout}
                className="flex w-full items-center gap-4 rounded-xl px-4 py-4 text-left font-semibold text-red-500 hover:bg-red-500/10"
              >
                <FiLogOut size={20} />
                Logout
              </button>
            </div>
          </>
        ) : (
          <section className="space-y-4 rounded-2xl border border-fog-200 bg-white p-5 dark:border-white/10 dark:bg-coal-raised">
            {section === "account" && <AccountPage user={user} token={token} onSave={onSave} onLogout={onLogout} />}
            {section === "notifications" && (
              <>
                <p className="text-sm text-ink-600 dark:text-neutral-300">
                  Push alerts show “New message” without message content.
                </p>
                {[
                  ["enabled", "Enable notifications"],
                  ["direct", "Direct messages"],
                  ["rooms", "Rooms"],
                ].map(([key, label]) => (
                  <label
                    key={key}
                    className="flex items-center justify-between rounded-xl border border-fog-200 p-4 dark:border-white/10"
                  >
                    <span>{label}</span>
                    <input
                      type="checkbox"
                      checked={settings[key]}
                      disabled={
                        busy || (key !== "enabled" && !settings.enabled)
                      }
                      onChange={(event) =>
                        save({
                          notificationSettings: {
                            ...settings,
                            [key]: event.target.checked,
                          },
                        })
                      }
                      className="h-5 w-5 accent-[#4f63f6]"
                    />
                  </label>
                ))}
              </>
            )}
            {section === "appearance" && (
              <>
                <p className="text-sm text-ink-600 dark:text-neutral-300">
                  Choose how Whisper looks on this device.
                </p>
                {[
                  ["Light", false],
                  ["Dark", true],
                ].map(([label, dark]) => (
                  <button
                    key={label}
                    type="button"
                    onClick={() => {
                      if (isDarkTheme !== dark) toggleTheme();
                    }}
                    aria-pressed={isDarkTheme === dark}
                    className="flex w-full items-center justify-between rounded-xl border border-fog-200 p-4 text-left dark:border-white/10"
                  >
                    <span>{label}</span>
                    {isDarkTheme === dark && (
                      <FiCheck className="text-iris-500" />
                    )}
                  </button>
                ))}
              </>
            )}
            {section === "privacy" && (
  <>
    <div >
      <h3 className="font-semibold">Account security</h3>
      <p className="text-sm text-ink-600 dark:text-neutral-300">
        Send a password reset link to your registered email.
      </p>
    </div>

    <button
      type="button"
      disabled={busy}
      onClick={resetPassword}
      className="rounded-xl border border-fog-200 px-4 py-2 text-sm font-semibold text-iris-600 disabled:opacity-50 dark:border-white/10 dark:text-iris-300"
    >
      Send password reset email
    </button>

    <hr />

    <div className="mt-8">
      <h3 className="font-semibold">Blocked users</h3>
      <p className="text-sm text-ink-600 dark:text-neutral-300">
        Manage accounts you have blocked.
      </p>
    </div>

    {blockedError && (
      <p role="alert" className="text-sm text-red-500">
        {blockedError}
      </p>
    )}

    {!blockedIds && (
      <p className="text-sm text-ink-600 dark:text-neutral-300">
        You haven't blocked anyone.
      </p>
    )}

    {blockedIds &&
      !blockedError &&
      blockedIds.split(",").map((id) => {
        const profile = blockedProfiles.find(
          (p) => String(p.id) === id,
        );

        return (
          <div
            key={id}
            className="flex items-center gap-3 rounded-xl border border-fog-200 p-3 dark:border-white/10"
          >
            <Avatar avatar={profile?.avatar} size={36} />

            <span className="min-w-0 flex-1 truncate">
              {profile ? `@${profile.username}` : "Blocked account"}
            </span>

            <button
              type="button"
              disabled={busy}
              onClick={() => unblock(id)}
              className="text-sm font-semibold text-iris-600 disabled:opacity-50 dark:text-iris-300"
            >
              Unblock
            </button>
          </div>
        );
      })}
  </>
)}
            {section === "info" && (
              <>
                <p className="text-sm text-ink-600 dark:text-neutral-300">
                  Whisper brings direct messages, voice messages and rooms
                  together.
                </p>
                <div className="space-y-3 rounded-xl border border-fog-200 p-4 text-sm dark:border-white/10">
                  <div className="flex justify-between gap-4">
                    <span>Platform</span>
                    <span>
                      {Capacitor.isNativePlatform() ? "Mobile" : "Web"}
                    </span>
                  </div>
                  <div className="flex justify-between gap-4">
                    <span>Version</span>
                    <span>
                      {appVersion
                        ? `v${String(appVersion).replace(/^v/i, "")}`
                        : "Unavailable"}
                    </span>
                  </div>
                  {version?.versionCode && (
                    <div className="flex justify-between gap-4">
                      <span>Build</span>
                      <span>{version.versionCode}</span>
                    </div>
                  )}
                </div>
                {Capacitor.getPlatform() === "android" && (
                  <>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={checkUpdate}
                      className="rounded-xl bg-iris-600 px-4 py-3 text-sm font-semibold text-white disabled:opacity-50"
                    >
                      {busy ? "Checking…" : "Check for updates"}
                    </button>
                    {updateStatus && (
                      <p
                        role="status"
                        className="text-sm text-ink-600 dark:text-neutral-300"
                      >
                        {updateStatus}
                      </p>
                    )}
                  </>
                )}
                <button
                  type="button"
                  onClick={() => setSection("help")}
                  className="block text-sm font-semibold text-iris-600 dark:text-iris-300"
                >
                  Visit Help center →
                </button>
              </>
            )}
            {section === "help" && (
              <>
                <p className="text-sm text-ink-600 dark:text-neutral-300">
                  Quick guides to using Whisper.
                </p>
                {helpTopics.map(([question, answer]) => (
                  <details
                    key={question}
                    className="rounded-xl border border-fog-200 p-4 dark:border-white/10"
                  >
                    <summary className="cursor-pointer font-semibold">
                      {question}
                    </summary>
                    <p className="mt-3 text-sm leading-relaxed text-ink-600 dark:text-neutral-300">
                      {answer}
                    </p>
                  </details>
                ))}
              </>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
