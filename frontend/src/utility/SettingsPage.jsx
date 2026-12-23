import { useEffect, useState } from "react";
import { Capacitor } from "@capacitor/core";
import {
  FiBell,
  FiShield,
  FiInfo,
  FiLogOut,
  FiChevronRight,
  FiSun,
  FiCheck,
  FiHelpCircle,
  FiKey,
  FiMoon,
  FiMail,
  FiUsers,
  FiRefreshCw,
  FiEdit3,
  FiHardDrive,
} from "react-icons/fi";
import Avatar from "./Avatar";
import AccountPage from "./AccountPage";
import StoragePage from "./StoragePage";
import { apiFetch } from "../lib/api";
import { getAndroidVersion } from "../lib/appUpdater";
import { notify } from "../lib/notify";
import { firebaseAuth } from "../lib/firebaseAuth";
import { sendPasswordResetEmail } from "firebase/auth";
import { requestPushPermission } from "../lib/pushNotifications";

const helpTopics = [
  [
    "How do I send a direct message?",
    "Open the sidebar, choose New message, and enter the person's username. They can accept or decline your request under Requests. Once accepted, open the chat and send a message.",
  ],
  [
    "How do I create or join a room?",
    "Open the sidebar and choose Private room to create one. To join, choose Join with ID and enter the room ID and password shared with you.",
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
  rooms,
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
  const enablePhoneNotifications = async () => {
    setBusy(true);
    try {
      const result = await requestPushPermission();
      if (result === "granted") notify.success("Phone notifications are enabled.");
      else notify.error("Allow notifications when prompted. If Android no longer asks, enable them in Whisper's app settings.");
    } catch { notify.error("Couldn't check phone notification permission. Please try again."); }
    finally { setBusy(false); }
  };
  const card =
    "rounded-2xl border border-fog-200 bg-white p-4 dark:border-white/10 dark:bg-coal-raised sm:p-5";
  const muted = "text-sm leading-relaxed text-ink-500 dark:text-neutral-400";
  const button =
    "inline-flex items-center justify-center gap-2 rounded-xl border border-fog-300 px-4 py-2.5 text-sm font-semibold transition hover:bg-fog-100 disabled:opacity-50 dark:border-white/15 dark:hover:bg-white/5";
  const heading = (title, description) => (
    <div className="space-y-1">
      <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
      <p className={muted}>{description}</p>
    </div>
  );
  const row = (Icon, label, description, action, danger = false) => (
    <button
      type="button"
      onClick={action}
      className={`group flex min-h-[72px] w-full items-center gap-3 rounded-xl px-3 py-3 text-left transition active:scale-[0.99] sm:px-4 ${danger ? "text-red-600 hover:bg-red-500/5 dark:text-red-400" : "hover:bg-fog-100 dark:hover:bg-white/5"}`}
    >
      <span
        className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${danger ? "bg-red-500/10 text-red-500" : "bg-fog-100 text-iris-600 dark:bg-white/5 dark:text-iris-300"}`}
      >
        <Icon size={19} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold">{label}</span>
        <span className="mt-0.5 block text-xs text-ink-500 dark:text-neutral-400">
          {description}
        </span>
      </span>
      <FiChevronRight className="shrink-0 text-ink-400 transition-transform group-hover:translate-x-0.5 dark:text-neutral-500" />
    </button>
  );

  return (
    <div className="scroll-thin min-h-0 min-w-0 flex-1 overflow-y-auto bg-fog-50 px-4 pt-4 pb-[calc(var(--safe-bottom)+1rem)] text-ink-900 dark:bg-coal dark:text-white sm:px-6 sm:pt-6">
      <div className="mx-auto w-full max-w-xl space-y-4 sm:space-y-6">
        {!section ? (
          <>
            {/* Modern identity card */}
            <div className="rounded-2xl border border-fog-200 bg-white p-4 dark:border-white/10 dark:bg-coal-raised sm:p-5">
              <div className="flex items-center gap-3 sm:gap-4">
                <div
                  className="h-[68px] w-[68px] shrink-0 overflow-hidden rounded-2xl bg-fog-100 dark:bg-white/5 sm:h-[76px] sm:w-[76px]"
                >
                  <div className="flex h-full w-full items-center justify-center [&_img]:!rounded-none [&_img]:!h-full [&_img]:!w-full [&_img]:object-cover [&>*]:!rounded-none [&>*]:!h-full [&>*]:!w-full">
                    <Avatar avatar={user.avatar} size={76} />
                  </div>
                </div>
                <div className="min-w-0 flex-1 space-y-.5">
                  <h2 className="break-words font-display text-xl font-bold leading-tight tracking-tight sm:text-2xl">
                    {user.displayName || user.username}
                  </h2>
                  <p className="break-all text-sm font-medium text-iris-600 dark:text-iris-300">
                    @{user.username}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onProfile}
                  aria-label="Edit profile"
                  title="Edit profile"
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-fog-100 text-iris-600 transition hover:bg-fog-200 active:scale-95 dark:bg-white/5 dark:text-iris-300 dark:hover:bg-white/10"
                >
                  <FiEdit3 size={17} />
                </button>
              </div>
              <div className="mt-4 rounded-xl bg-fog-50 px-3.5 py-3 dark:bg-white/5 sm:px-4">
                <p className="text-xs font-medium text-ink-500 dark:text-neutral-400">Bio</p>
                {user.bio?.trim() ? (
                  <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed text-ink-700 dark:text-neutral-200 italic">{user.bio}</p>
                ) : (
                  <p className="mt-1 text-sm text-ink-400 dark:text-neutral-500 italic">No bio added yet.</p>
                )}
              </div>
            </div>
            <div className="overflow-hidden rounded-2xl border border-fog-200 bg-white p-1.5 dark:border-white/10 dark:bg-coal-raised sm:p-2">
              {row(FiKey, "Account", "Email and account management", () =>
                setSection("account"),
              )}
              {row(FiBell, "Notifications", "Manage message alerts", () =>
                setSection("notifications"),
              )}
              {row(FiShield, "Privacy", "Security and blocked users", () =>
                setSection("privacy"),
              )}
              {row(FiHardDrive, "Storage", "Manage shared files", () => setSection("storage"))}
              {row(FiSun, "Appearance", "Customize your theme", () =>
                setSection("appearance"),
              )}
              {row(
                FiHelpCircle,
                "Help center",
                "Frequently asked questions",
                () => setSection("help"),
              )}
              {row(FiInfo, "App info", "Version and updates", () =>
                setSection("info"),
              )}
              {row(
                FiLogOut,
                "Logout",
                "Sign out of your account",
                onLogout,
                true,
              )}
            </div>
          </>
        ) : (
          <div className="space-y-4 sm:space-y-6">
            {section === "storage" && <StoragePage user={user} token={token} rooms={rooms} />}
            {section === "account" && (
              <AccountPage
                user={user}
                token={token}
                onSave={onSave}
                onLogout={onLogout}
              />
            )}
            {section === "notifications" && (
              <>
                <p className={muted}>
                  {"Android push alerts show the sender or room name without message content."}
                </p>
                {Capacitor.getPlatform() === "android" && <button type="button" disabled={busy} onClick={enablePhoneNotifications} className={button}>Check phone notification permission</button>}
                <div
                  className={`${card} divide-y divide-fog-200 dark:divide-white/10`}
                >
                  {[
                    [
                      "enabled",
                      "Enable notifications",
                      "Allow push notifications",
                    ],
                    [
                      "direct",
                      "Direct messages",
                      "Alerts for private conversations",
                    ],
                    ["rooms", "Rooms", "Alerts for room messages"],
                  ].map(([key, label, description]) => (
                    <label
                      key={key}
                      className="flex items-center justify-between gap-3 py-4 first:pt-0 last:pb-0"
                    >
                      <span className="min-w-0">
                        <span className="block text-sm font-semibold">
                          {label}
                        </span>
                        <span className="mt-1 block text-xs text-ink-500 dark:text-neutral-400">
                          {description}
                        </span>
                      </span>
                      <span className="relative shrink-0">
                        <input
                          type="checkbox"
                          role="switch"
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
                          className="peer sr-only"
                        />
                        <span className="block h-6 w-11 rounded-full bg-fog-300 transition peer-checked:bg-iris-600 peer-focus-visible:ring-2 peer-focus-visible:ring-iris-500 peer-disabled:opacity-50 dark:bg-white/20" />
                        <span className="pointer-events-none absolute left-1 top-1 h-4 w-4 rounded-full bg-white transition-transform peer-checked:translate-x-5" />
                      </span>
                    </label>
                  ))}
                </div>
              </>
            )}
            {section === "appearance" && (
              <>
                <p className={muted}>Choose how Whisper looks on this device.</p>
                <div className="space-y-1 rounded-2xl border border-fog-200 bg-white p-1.5 dark:border-white/10 dark:bg-coal-raised sm:p-2">
                  {[
                    ["Light", "Clean and bright appearance", false, FiSun],
                    ["Dark", "Soft and comfortable appearance", true, FiMoon],
                  ].map(([label, description, dark, Icon]) => {
                    const selected = isDarkTheme === dark;
                    return (
                      <button
                        key={label}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => { if (!selected) toggleTheme(); }}
                        className={`flex min-h-[64px] w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition sm:px-4 ${selected ? "bg-fog-50 dark:bg-white/5" : "hover:bg-fog-100 dark:hover:bg-white/5"}`}
                      >
                        <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl ${dark ? "bg-ink-950 text-white" : "bg-fog-100 text-iris-600"}`}>
                          <Icon size={19} />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-sm font-semibold">{label}</span>
                          <span className="mt-0.5 block text-xs text-ink-500 dark:text-neutral-400">{description}</span>
                        </span>
                        <span className={`grid h-5 w-5 shrink-0 place-items-center rounded-full border ${selected ? "border-iris-600 bg-iris-600 text-white" : "border-fog-300 dark:border-white/20"}`}>
                          {selected && <FiCheck size={13} />}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </>
            )}
            {section === "privacy" && (
              <>
                {heading(
                  "Account security",
                  "Send a password reset link to your registered email.",
                )}
                <div className={`${card} space-y-4`}>
                  <div className="flex items-center gap-3">
                    <FiKey className="shrink-0 text-iris-500" size={22} />
                    <div className="min-w-0">
                      <span className="text-xs text-ink-500 dark:text-neutral-400">
                        Registered email
                      </span>
                      <p className={`${muted} break-all`}>
                        {user.email || "No email available"}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={resetPassword}
                    className={`${button} w-full sm:w-auto`}
                  >
                    <FiMail size={16} />
                    Send password reset email
                  </button>
                </div>
                <hr className="border-fog-200 dark:border-white/10" />
                {heading("Blocked users", "Manage accounts you have blocked.")}
                <div className={`${card} space-y-3`}>
                  {blockedError && (
                    <p role="alert" className="text-sm text-red-500">
                      {blockedError}
                    </p>
                  )}
                  {!blockedIds && (
                    <div className="flex flex-col items-center gap-2 py-5 text-center">
                      <FiUsers size={26} className="text-ink-400" />
                      <p className={muted}>You haven't blocked anyone.</p>
                    </div>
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
                          className="flex flex-wrap items-center gap-3 rounded-xl border border-fog-200 p-3 dark:border-white/10"
                        >
                          <Avatar avatar={profile?.avatar} size={36} />
                          <span className="min-w-0 flex-1 truncate text-sm font-medium">
                            {profile
                              ? `@${profile.username}`
                              : "Blocked account"}
                          </span>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => unblock(id)}
                            className={button}
                          >
                            Unblock
                          </button>
                        </div>
                      );
                    })}
                </div>
              </>
            )}
            {section === "info" && (
              <>
                <p className={muted}>
                  {
                    "Whisper brings direct messages, voice messages and rooms together."
                  }
                </p>
                <div
                  className={`${card} divide-y divide-fog-200 dark:divide-white/10`}
                >
                  {[
                    [
                      "Platform",
                      Capacitor.isNativePlatform() ? "Mobile" : "Web",
                    ],
                    [
                      "Version",
                      appVersion
                        ? `v${String(appVersion).replace(/^v/i, "")}`
                        : "Unavailable",
                    ],
                    ...(version?.versionCode
                      ? [["Build", version.versionCode]]
                      : []),
                  ].map(([label, value]) => (
                    <div
                      key={label}
                      className="flex justify-between gap-4 py-3 text-sm first:pt-0 last:pb-0"
                    >
                      <span className={muted}>{label}</span>
                      <span className="break-all font-semibold">{value}</span>
                    </div>
                  ))}
                </div>
                {Capacitor.getPlatform() === "android" && (
                  <div className={`${card} space-y-3`}>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={checkUpdate}
                      className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-iris-600 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50 sm:w-auto"
                    >
                      <FiRefreshCw
                        size={16}
                        className={busy ? "animate-spin" : ""}
                      />
                      {busy ? "Checking…" : "Check for updates"}
                    </button>
                    {updateStatus && (
                      <p role="status" className={muted}>
                        {updateStatus}
                      </p>
                    )}
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => setSection("help")}
                  className={`${button} w-full`}
                >
                  <FiHelpCircle size={16} />
                  Visit Help center
                  <FiChevronRight size={16} />
                </button>
              </>
            )}
            {section === "help" && (
              <>
                <p className={muted}>{"Quick guides to using Whisper."}</p>
                <div className="space-y-3">
                  {helpTopics.map(([question, answer]) => (
                    <details key={question} className={`${card} group`}>
                      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-sm font-semibold [&::-webkit-details-marker]:hidden">
                        {question}
                        <FiChevronRight className="shrink-0 transition-transform group-open:rotate-90" />
                      </summary>
                      <p
                        className={`mt-3 border-t border-fog-200 pt-3 dark:border-white/10 ${muted}`}
                      >
                        {answer}
                      </p>
                    </details>
                  ))}
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
