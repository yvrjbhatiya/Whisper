import { useEffect, useState } from "react";
import { Capacitor, registerPlugin } from "@capacitor/core";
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
  FiUsers,
  FiRefreshCw,
  FiEdit3,
  FiHardDrive,
  FiShare2,
  FiMonitor,
  FiBellOff,
  FiMessageCircle,
  FiMessageSquare,
  FiUser,
} from "react-icons/fi";
import logo from "../images/logo.svg";
import Avatar from "./Avatar";
import AvatarPicker from "./AvatarPicker";
import { useAvatarSelection } from "../lib/useAvatarSelection";
import AccountPage from "./AccountPage";
import StoragePage from "./StoragePage";
import DevicesPage from "./DevicesPage";
import PrivacyControls from "./PrivacyControls";
import AppLockSettings from "./AppLockSettings";
import { chatTitle } from "../lib/chatTitle";
import EncryptionStatus from "./EncryptionStatus";
import { apiFetch, apiRead } from "../lib/api";
import { API_URL } from "../lib/config";
import { getAndroidVersion } from "../lib/appUpdater";
import { useActions, usePreferences } from "../lib/useActions";
import { notify } from "../lib/notify";

const appShare = registerPlugin("AppShare");

const helpTopics = [
  [
    "How do I send a direct message?",
    "Tap +, find a username, and send a request. You can chat once they accept.",
  ],
  [
    "How do I create or join a group?",
    "Choose Private group to create one. To join, choose Join with ID and enter the group ID and password.",
  ],
  [
    "Where is the group ID?",
    "Tap the group name. Use the eye to show or hide the ID. You can copy it even while hidden.",
  ],
  [
    "What is the file size limit?",
    "You can send files up to 3 MB using the paperclip.",
  ],
  [
    "Does clearing a chat delete it for everyone?",
    "No. Open the chat profile and select Clear chat. Only your history is cleared.",
  ],
  [
    "What happens when I block someone?",
    "Tap Block user on their profile. Their messages in shared groups remain visible.",
  ],
];

export default function SettingsPage({
  user,
  token,
  rooms,
  chatLocks,
  encryptionAccount,
  onLockChat,
  storageCacheRef,
  onSave,
  onProfile,
  onLogout,
  toggleTheme,
  themeMode = "system",
  setThemeMode,
  fontSizeMode = "system",
  setFontSizeMode,
  onCheckUpdate,
  section,
  setSection,
}) {
  const avatarPicker = useAvatarSelection(user, token, onSave);
  const { run, pending } = useActions();
  const updates = usePreferences("notificationSettings", token, onSave);
  const checking = pending.has("update");
  const sharing = pending.has("share");
  const [blockedProfiles, setBlockedProfiles] = useState([]);
  const [blockedError, setBlockedError] = useState("");
  const [version, setVersion] = useState(null);
  const [updateStatus, setUpdateStatus] = useState("");
  const blockedIds = (user.blockedUsers || []).map(String).join(",");
  const settings = {
    enabled: updates.checked("enabled", user.notificationSettings?.enabled !== false),
    direct: user.notificationSettings?.direct !== false,
    rooms: user.notificationSettings?.rooms !== false,
    previews: user.notificationSettings?.previews !== false,
    sender: user.notificationSettings?.sender !== false,
  };
  const appVersion =
    Capacitor.getPlatform() === "android"
      ? version?.versionName
      : import.meta.env.VITE_APP_VERSION || "2.0.7";

  useEffect(() => {
    if (section !== "privacy" || !blockedIds) return undefined;
    const missing = blockedIds.split(",").filter(id => !blockedProfiles.some(p => String(p.id) === id));
    setBlockedError("");
    if (!missing.length) return;
    let cancelled = false;
    apiRead(`/api/users/profiles?ids=${encodeURIComponent(missing.join(","))}`, token)
      .then((data) => {
        if (!cancelled && data.profiles?.length) setBlockedProfiles(prev => [...prev, ...data.profiles]);
      })
      .catch(() => {
        if (!cancelled)
          setBlockedError(
            "Couldn't load blocked users. Reopen Privacy to retry.",
          );
      });
    return () => {
      cancelled = true;
    };
  }, [section, token, blockedIds, blockedProfiles]);

  useEffect(() => {
    if (section !== "info") return;
    getAndroidVersion()
      .then(setVersion)
      .catch(() => setVersion(null));
  }, [section]);

  const unblock = (id) => run(id, async () => {
    try {
      const data = await apiFetch(
        `/api/users/blocked/${encodeURIComponent(id)}`,
        { method: "POST", token, body: { blocked: false } },
      );
      onSave(data.user, { blockedUsers: true });
    } catch (error) {
      notify.fail(error, "Couldn't unblock this user.");
    }
  });
  const checkUpdate = () => run("update", async () => {
    setUpdateStatus("");
    try {
      setUpdateStatus(
        (await onCheckUpdate())
          ? "Update available."
          : "You're using the latest available version.",
      );
    } catch {
      setUpdateStatus("Couldn't check for updates. Please try again.");
    }
  });
  const shareApp = () => run("share", async () => {
    try {
      if (
        Capacitor.getPlatform() === "android" &&
        Capacitor.isPluginAvailable("AppShare")
      ) {
        await appShare.share();
      } else {
        const response = await fetch(
          `${API_URL}/api/app-update/android?versionCode=0`,
        );
        if (!response.ok) throw new Error("The APK is unavailable.");
        const update = await response.json();
        if (
          !update.available ||
          !/^https:\/\//i.test(update.url) ||
          !/^[a-f0-9]{64}$/i.test(update.sha256)
        )
          throw new Error("The APK is unavailable.");
        const download = await fetch(update.url);
        if (!download.ok) throw new Error("Couldn't download the APK.");
        const bytes = await download.arrayBuffer();
        const digest = await crypto.subtle.digest("SHA-256", bytes);
        const hash = Array.from(new Uint8Array(digest), (byte) =>
          byte.toString(16).padStart(2, "0"),
        ).join("");
        if (hash !== update.sha256.toLowerCase())
          throw new Error("The APK couldn't be verified.");
        const file = new File([bytes], "Whisper.apk", {
          type: "application/vnd.android.package-archive",
        });
        let shared = false;
        if (navigator.canShare?.({ files: [file] }) && navigator.share) {
          try {
            await navigator.share({ title: "Whisper", files: [file] });
            shared = true;
          } catch (error) {
            if (error?.name === "AbortError") throw error;
          }
        }
        if (!shared) {
          const url = URL.createObjectURL(file);
          const link = document.createElement("a");
          link.href = url;
          link.download = file.name;
          document.body.appendChild(link);
          link.click();
          link.remove();
          setTimeout(() => URL.revokeObjectURL(url), 60000);
          notify.info("APK downloaded. You can share the file.");
        }
      }
    } catch (error) {
      if (error?.name !== "AbortError")
        notify.error(
          error?.message || "Couldn't share the APK. Please try again.",
        );
    }
  });
  const card =
    "rounded-2xl border border-fog-200 bg-white card-pad dark:border-white/10 dark:bg-coal-raised";
  const muted = "text-sm leading-relaxed text-ink-500 dark:text-neutral-400";
  const button =
    "inline-flex items-center justify-center gap-2 rounded-xl border border-iris-500/30 bg-iris-500/10 px-4 py-2.5 text-sm font-semibold text-iris-600 transition hover:bg-iris-500/20 disabled:opacity-50 dark:text-iris-300";
  const menuCard =
    "overflow-hidden rounded-2xl border border-fog-200 bg-white p-1.5 dark:border-white/10 dark:bg-coal-raised sm:p-2";
  const settingsGroups = [
    {
      title: "Security",
      items: [
        [FiKey, "Account", "account"],
        [FiShield, "Privacy", "privacy"],
        [FiMonitor, "Devices", "devices"],
      ],
    },
    {
      title: "Preferences",
      items: [
        [FiBell, "Notifications", "notifications"],
        [FiSun, "Appearance", "appearance"],
        [FiHardDrive, "Storage", "storage"],
      ],
    },
    {
      title: "Support",
      items: [
        [FiHelpCircle, "Help center", "help"],
        [FiInfo, "App info", "info"],
      ],
    },
  ];
  const row = (Icon, label, action, danger = false) => (
    <button
      type="button"
      onClick={action}
      className={`group flex min-h-[56px] w-full min-w-0 items-center gap-3 rounded-xl px-3 py-2.5 text-left transition active:scale-[0.99] sm:px-4 ${danger ? "text-red-600 hover:bg-red-500/5 dark:text-red-400" : "hover:bg-fog-100 dark:hover:bg-white/5"}`}
    >
      <span
        className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${danger ? "bg-red-500/10 text-red-500" : "bg-fog-100 text-iris-600 dark:bg-white/5 dark:text-iris-300"}`}
      >
        <Icon size={19} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold">{label}</span>
      </span>
      <FiChevronRight className="shrink-0 text-ink-400 transition-transform group-hover:translate-x-0.5 dark:text-neutral-500" />
    </button>
  );

  return (
    <div className="scroll-thin min-h-0 min-w-0 flex-1 overflow-y-auto bg-fog-50 page-content text-ink-900 dark:bg-coal dark:text-white">
      <div className="mx-auto w-full max-w-xl page-stack">
        {!section ? (
          <>
            <div className="rounded-2xl border border-fog-200 bg-white card-pad dark:border-white/10 dark:bg-coal-raised">
              <div className="identity-row">
                <button
                  type="button"
                  aria-label="Choose avatar"
                  disabled={avatarPicker.saving}
                  onClick={() => avatarPicker.setOpen(true)}
                  className="identity-avatar rounded-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-iris-500 disabled:opacity-60"
                >
                  <Avatar avatar={avatarPicker.avatar} size="100%" />
                </button>
                <div className="min-w-0 flex-1 space-y-1">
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
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-fog-100 text-iris-600 transition hover:bg-fog-200 active:scale-95 dark:bg-white/5 dark:text-iris-300 dark:hover:bg-white/10"
                >
                  <FiEdit3 size={17} />
                </button>
              </div>
              <div className="mt-4 rounded-xl bg-fog-50 px-3.5 py-3 dark:bg-white/5 sm:px-4">
                <p className="text-xs font-medium text-ink-500 dark:text-neutral-400">
                  Bio
                </p>
                {user.bio?.trim() ? (
                  <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed text-ink-700 dark:text-neutral-200 italic">
                    {user.bio}
                  </p>
                ) : (
                  <p className="mt-1 text-sm text-ink-400 dark:text-neutral-500 italic">
                    No bio added yet.
                  </p>
                )}
              </div>
            </div>
            <div className="page-stack">
              {settingsGroups.map(({ title, items }) => (
                <section key={title} className="min-w-0 space-y-2">
                  <h3 className="px-1 text-sm font-medium text-ink-500 dark:text-neutral-400">
                    {title}
                  </h3>
                  <div className={menuCard}>
                    {items.map(([Icon, label, destination], index) => (
                      <div key={destination}>
                        {index > 0 && (
                          <div className="mx-3 border-t border-fog-200 dark:border-white/10" />
                        )}
                        {row(Icon, label, () => setSection(destination))}
                      </div>
                    ))}
                  </div>
                </section>
              ))}
              <div className={menuCard}>
                {row(FiLogOut, "Logout", onLogout, true)}
              </div>
            </div>
          </>
        ) : (
          <div className="page-stack">
            {section === "storage" && (
              <StoragePage
                lockedRooms={chatLocks.locked}
                user={user}
                token={token}
                rooms={rooms}
                storageCacheRef={storageCacheRef}
              />
            )}
            {section === "devices" && (
              <DevicesPage token={token} onLogout={onLogout} />
            )}
            {section === "account" && (
              <AccountPage
                user={user}
                token={token}
                onSave={onSave}
                onLogout={onLogout}
              />
            )}
            {section === "notifications" && (
              <div className="min-w-0 space-y-6">
                {/* Notification settings */}
                {[
                  {
                    title: null,
                    items: [
                      [
                        "enabled",
                        settings.enabled ? FiBell : FiBellOff,
                        "Allow notifications",
                        settings.enabled
                          ? "Receive notifications from Whisper"
                          : "Notifications are paused",
                      ],
                    ],
                  },
                  {
                    title: "Message notifications",
                    items: [
                      [
                        "direct",
                        FiMessageCircle,
                        "Direct messages",
                        "Messages from individual chats",
                      ],
                      [
                        "rooms",
                        FiUsers,
                        "Group messages",
                        "Messages from your groups",
                      ],
                    ],
                  },
                  {
                    title: "Notification privacy",
                    items: [
                      [
                        "previews",
                        FiMessageSquare,
                        "Message previews",
                        "Show message content",
                      ],
                      [
                        "sender",
                        FiUser,
                        "Sender names",
                        "Show who sent the message",
                      ],
                    ],
                  },
                ].map(({ title, items }, groupIndex) => (
                  <section
                    key={title || "general"}
                    className="min-w-0 space-y-2"
                  >
                    {title && (
                      <h3 className="px-1 text-xs font-medium text-iris-600 dark:text-iris-300">
                        {title}
                      </h3>
                    )}

                    <div className="overflow-hidden rounded-2xl border border-fog-200 bg-white dark:border-white/10 dark:bg-coal-raised">
                      {items.map(([key, Icon, label, description], index) => {
                        return (
                          <div key={key}>
                            {index > 0 && (
                              <div className="mx-4 border-t border-fog-200 dark:border-white/10" />
                            )}

                            <label
                              className="flex min-h-[72px] min-w-0 cursor-pointer items-center gap-3 px-4 py-3.5 transition hover:bg-fog-50 dark:hover:bg-white/5"
                            >
                              <span
                                className={`flex shrink-0 items-center justify-center ${
                                  groupIndex === 0
                                    ? "h-11 w-11 rounded-xl bg-iris-500/10 text-iris-600 dark:text-iris-300"
                                    : "h-6 w-6 text-ink-500 dark:text-neutral-400"
                                }`}
                              >
                                <Icon size={groupIndex === 0 ? 22 : 19} />
                              </span>

                              <span className="min-w-0 flex-1 space-y-1">
                                <span className="block text-sm font-medium leading-snug">
                                  {label}
                                </span>

                                <span className="block text-xs leading-relaxed text-ink-500 dark:text-neutral-400">
                                  {description}
                                </span>
                              </span>

                              {/* Toggle */}
                              <span className="relative shrink-0">
                                <input
                                  type="checkbox"
                                  role="switch"
                                  aria-label={label}
                                  checked={updates.checked(key, settings[key])}
                                  aria-busy={updates.busy(key)}
                                  onChange={(event) =>
                                    updates.change(key, event.target.checked)
                                  }
                                  className="peer sr-only"
                                />

                                <span className="block h-6 w-11 rounded-full bg-fog-300 transition-colors duration-200 peer-checked:bg-iris-600 peer-focus-visible:ring-2 peer-focus-visible:ring-iris-500 peer-focus-visible:ring-offset-2 dark:bg-white/20" />

                                <span className="pointer-events-none absolute left-1 top-1 h-4 w-4 rounded-full bg-white transition-transform duration-200 peer-checked:translate-x-5" />
                              </span>
                            </label>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                ))}

              </div>
            )}
            {section === "appearance" && (
              <>
                <p className="px-1 text-sm font-semibold">Theme</p>
                <div className="mt-2 space-y-1 rounded-2xl border border-fog-200 bg-white p-1.5 dark:border-white/10 dark:bg-coal-raised sm:p-2">
                  {[
                    ["System", "system", FiMonitor],
                    ["Light", "light", FiSun],
                    ["Dark", "dark", FiMoon],
                  ].map(([label, mode, Icon]) => {
                    const dark =
                      mode === "dark" ||
                      (mode === "system" &&
                        document.documentElement.classList.contains("dark"));
                    const selected = themeMode === mode;
                    return (
                      <button
                        key={label}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => {
                          if (setThemeMode) setThemeMode(mode);
                          else if (!selected && mode !== "system")
                            toggleTheme();
                        }}
                        className={`flex min-h-[58px] w-full items-center gap-3 rounded-xl px-3 py-2 text-left transition sm:px-4 ${selected ? "bg-fog-50 dark:bg-white/5" : "hover:bg-fog-100 dark:hover:bg-white/5"}`}
                      >
                        <span
                          className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl ${dark ? "bg-ink-950 text-white" : "bg-fog-100 text-iris-600"}`}
                        >
                          <Icon size={19} />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-sm font-semibold">
                            {label}
                          </span>
                        </span>
                        <span
                          className={`grid h-5 w-5 shrink-0 place-items-center rounded-full border ${selected ? "border-iris-600 bg-iris-600 text-ink-950" : "border-fog-300 dark:border-white/20"}`}
                        >
                          {selected && <FiCheck size={13} />}
                        </span>
                      </button>
                    );
                  })}
                </div>
                <p className="mt-5 px-1 text-sm font-semibold">Font size</p>
                <div className="mt-2 space-y-1 rounded-2xl border border-fog-200 bg-white p-1.5 dark:border-white/10 dark:bg-coal-raised sm:p-2">
                  {[
                    ["System Default", "system"],
                    ["Small", "small"],
                    ["Medium", "medium"],
                    ["Large", "large"],
                  ].map(([label, mode]) => {
                    const selected = fontSizeMode === mode;
                    return (
                      <button
                        key={mode}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => setFontSizeMode?.(mode)}
                        className={`flex min-h-[48px] w-full items-center gap-3 rounded-xl px-3 py-2 text-left transition sm:px-4 ${selected ? "bg-fog-50 dark:bg-white/5" : "hover:bg-fog-100 dark:hover:bg-white/5"}`}
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block text-sm font-semibold">
                            {label}
                          </span>
                        </span>
                        <span
                          aria-hidden="true"
                          className="w-8 shrink-0 text-center font-semibold leading-none text-ink-500 dark:text-neutral-400"
                          style={{
                            fontSize:
                              mode === "small"
                                ? "0.875rem"
                                : mode === "medium"
                                  ? "1.0625rem"
                                  : mode === "large"
                                    ? "1.1875rem"
                                    : "1rem",
                          }}
                        >
                          Aa
                        </span>
                        <span
                          className={`grid h-5 w-5 shrink-0 place-items-center rounded-full border ${selected ? "border-iris-600 bg-iris-600 text-ink-950" : "border-fog-300 dark:border-white/20"}`}
                        >
                          {selected && <FiCheck size={13} />}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </>
            )}
            {section === "privacy" && (
              <div className="min-w-0 space-y-5">
                <PrivacyControls
                  user={user}
                  rooms={rooms}
                  token={token}
                  onSave={onSave}
                />
                <section className="space-y-2.5">
                  <div className="space-y-1 px-1">
                    <h3 className="text-xs font-medium text-iris-600 dark:text-iris-300">
                      Security
                    </h3>
                  </div>
                  <div className="overflow-hidden rounded-[14px] border border-fog-200 bg-white dark:border-white/10 dark:bg-coal-raised">
                    {[
                      [
                        FiInfo,
                        "Message encryption",
                        "",
                        <div className="space-y-3">
                          <EncryptionStatus showLabel={false} account={encryptionAccount || {}} />
                          <p className={muted}>Account sign-in does not verify an encryption device. Password recovery cannot recover encryption keys.</p>
                        </div>,
                      ],
                      [
                        FiShield,
                        "App lock",
                        "Protect Whisper on this device.",
                        <AppLockSettings />,
                      ],
                      ...(chatLocks.supported ? [[
                        FiShield,
                        "Chat lock",
                        "Hide private conversations on this device.",
                        <div className="space-y-2">
                          <p className={muted}>Set an app PIN first. Open Locked Chats in All to view a chat or remove its lock. This protects access on this phone only.</p>
                          {rooms.filter(room => (room.isDirect || room.isPrivate) && !room.kicked && !room.historyCleared)
                            .map(room => <button key={room.name} type="button"
                              className="flex min-h-11 w-full items-center justify-between gap-3 text-sm"
                              onClick={() => onLockChat(room.name)}>
                              <span className="truncate">{chatTitle(room)}</span>
                              <span className="text-iris-600 dark:text-iris-300">Lock</span>
                            </button>)}
                        </div>,
                      ]] : []),
                      [
                        FiUsers,
                        "Blocked users",
                        (user.blockedUsers || []).length
                          ? `${user.blockedUsers.length} blocked accounts`
                          : "No blocked accounts",
                        <div className="space-y-2">
                          {blockedError && (
                            <p role="alert" className="text-xs text-red-500">
                              {blockedError}
                            </p>
                          )}
                          {!blockedIds && (
                            <div className="rounded-xl bg-fog-50 px-4 py-5 text-center dark:bg-white/5">
                              <p className="text-xs text-ink-500 dark:text-neutral-400">
                                You haven't blocked anyone.
                              </p>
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
                                  className="flex min-h-[58px] items-center gap-3 rounded-xl bg-fog-50 p-3 dark:bg-white/5"
                                >
                                  <Avatar avatar={profile?.avatar} size={36} />
                                  <div className="min-w-0 flex-1">
                                    <p className="truncate text-sm font-semibold">
                                      {profile?.displayName ||
                                        profile?.username ||
                                        "Blocked account"}
                                    </p>
                                    {profile?.username && (
                                      <p className="truncate text-xs text-ink-500 dark:text-neutral-400">
                                        @{profile.username}
                                      </p>
                                    )}
                                  </div>
                                  <button
                                    type="button"
                                    disabled={pending.has(id)} aria-busy={pending.has(id)}
                                    onClick={() => unblock(id)}
                                    className="shrink-0 rounded-lg bg-iris-500/10 px-3 py-2 text-xs font-semibold text-iris-600 transition hover:bg-iris-500/20 disabled:opacity-50 dark:text-iris-300"
                                  >
                                    Unblock
                                  </button>
                                </div>
                              );
                            })}
                        </div>,
                      ],
                    ].map(([Icon, label, , content], index) => (
                      <div key={label}>
                        {index > 0 && (
                          <div className="mx-3 border-t border-fog-200 dark:border-white/10" />
                        )}
                        <details className="group">
                          <summary className="flex min-h-[52px] cursor-pointer list-none items-center gap-3 px-3 py-2.5 transition hover:bg-fog-50 dark:hover:bg-white/5 [&::-webkit-details-marker]:hidden">
                            <Icon
                              size={18}
                              className="shrink-0 text-ink-500 dark:text-neutral-400"
                            />
                            <span className="min-w-0 flex-1">
                              <span className="block text-sm font-medium">
                                {label}
                              </span>
                            </span>
                            {label === "Blocked users" && (
                              <span className="text-xs text-ink-500 dark:text-neutral-400">
                                {(user.blockedUsers || []).length}
                              </span>
                            )}
                            <FiChevronRight
                              size={15}
                              className="shrink-0 text-ink-400 transition-transform group-open:rotate-90"
                            />
                          </summary>
                          <div className="px-4 pb-4 pt-1">{content}</div>
                        </details>
                      </div>
                    ))}
                  </div>
                </section>
              </div>
            )}
            {section === "info" && (
              <>
                <div className="flex flex-col items-center gap-2 py-2">
                  <img src={logo} alt="Whisper logo" className="h-20 w-20" />
                  <span className="font-display text-xl font-bold">
                    Whisper
                  </span>
                </div>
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
                      disabled={checking}
                      onClick={checkUpdate}
                      className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-iris-600 px-4 py-2.5 text-sm font-semibold text-ink-950 disabled:opacity-50 sm:w-auto"
                    >
                      <FiRefreshCw
                        size={16}
                        className={checking ? "animate-spin" : ""}
                      />
                      {checking ? "Checking…" : "Check for updates"}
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
                  onClick={shareApp}
                  disabled={sharing}
                  className={`${button} w-full`}
                >
                  <FiShare2 size={16} />
                  {sharing ? "Preparing…" : "Share app"}
                </button>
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
                <p className={muted}>{"Quick guides."}</p>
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
      {avatarPicker.open && (
        <AvatarPicker
          value={avatarPicker.avatar}
          onClose={() => avatarPicker.setOpen(false)}
          onSelect={avatarPicker.selectAvatar}
        />
      )}
    </div>
  );
}
