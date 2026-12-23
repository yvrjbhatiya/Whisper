import { useEffect, useMemo, useState } from "react";
import {
  FiBell,
  FiBellOff,
  FiFileText,
  FiLink,
  FiTrash2,
  FiSlash,
  FiUsers,
  FiChevronRight,
  FiChevronDown,
  FiHardDrive,
  FiImage,
  FiHash,
  FiAlertCircle,
  FiMessageSquare,
} from "react-icons/fi";

import { apiFetch } from "../lib/api";
import { notify } from "../lib/notify";
import { cachedAttachment, removeCachedAttachment } from "../lib/attachmentCache";
import Avatar from "./Avatar";
import AttachmentMessage from "./AttachmentMessage";

const card =
  "rounded-2xl border border-fog-200 bg-white dark:border-white/10 dark:bg-coal-raised";

const muted =
  "text-xs leading-relaxed text-ink-500 dark:text-neutral-400";

const divider =
  "border-t border-fog-200 dark:border-white/10";

/* Reusable settings row */
function SettingRow({
  icon: Icon,
  label,
  description,
  onClick,
  disabled = false,
  danger = false,
  trailing,
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={`
        group flex w-full items-center gap-3
        rounded-xl px-2.5 py-2.5 text-left
        transition disabled:cursor-not-allowed
        disabled:opacity-50 sm:px-3
        ${
          danger
            ? "hover:bg-red-500/5"
            : "hover:bg-fog-100 dark:hover:bg-white/5"
        }
      `}
    >
      <span
        className={`
          grid h-10 w-10 shrink-0 place-items-center
          rounded-xl
          ${
            danger
              ? "bg-red-500/10 text-red-500"
              : "bg-fog-100 text-iris-600 dark:bg-white/5 dark:text-iris-300"
          }
        `}
      >
        <Icon size={18} />
      </span>

      <span className="min-w-0 flex-1">
        <span
          className={`block text-sm font-semibold ${
            danger ? "text-red-600 dark:text-red-400" : ""
          }`}
        >
          {label}
        </span>

        {description && (
          <span className={`mt-0.5 block ${muted}`}>
            {description}
          </span>
        )}
      </span>

      {trailing}

      <FiChevronRight
        size={16}
        className="
          shrink-0 text-ink-400
          transition-transform
          group-hover:translate-x-0.5
          dark:text-neutral-500
        "
      />
    </button>
  );
}

/* Empty state */
function EmptyState({ icon: Icon, text }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-3 py-7 text-center">
      <span className="grid h-11 w-11 place-items-center rounded-xl bg-fog-100 text-ink-400 dark:bg-white/5 dark:text-neutral-500">
        <Icon size={21} />
      </span>

      <p className="text-xs text-ink-500 dark:text-neutral-400">
        {text}
      </p>
    </div>
  );
}

/* Main contact page */
export default function ContactPage({
  userId,
  token,
  viewer,
  cached,
  room,
  rooms,
  onViewerChange,
  onMute,
  onClearChat,
  onDeleteChat,
  onOpenGroup,
  onForward,
  onBack,
}) {
  const [profile, setProfile] = useState(cached || null);
  const [messages, setMessages] = useState([]);
  const [groups, setGroups] = useState([]);

  const [error, setError] = useState("");
  const [groupsError, setGroupsError] = useState("");
  const [mediaError, setMediaError] = useState("");

  const [groupsLoading, setGroupsLoading] = useState(true);
  const [openingGroup, setOpeningGroup] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const [section, setSection] = useState("media");
  const [storageOpen, setStorageOpen] = useState(false);
  const [, setCacheVersion] = useState(0);

  useEffect(() => {
    const onCacheChange = () => setCacheVersion((version) => version + 1);
    window.addEventListener("whisper-attachment-cache", onCacheChange);
    return () => window.removeEventListener("whisper-attachment-cache", onCacheChange);
  }, []);

  const blocked = (viewer?.blockedUsers || []).some(
    (id) => String(id) === String(userId)
  );

  /* Load contact information */
  useEffect(() => {
    let active = true;

    setProfile(cached || null);
    setMessages([]);
    setGroups([]);
    setError("");
    setGroupsError("");
    setMediaError("");
    setGroupsLoading(true);
    setLoading(true);
    setStorageOpen(false);

    apiFetch(
      `/api/users/profile/${encodeURIComponent(userId)}`,
      { token }
    )
      .then((data) => {
        if (active) setProfile(data.profile);
      })
      .catch((err) => {
        if (active) setError(err.message);
      });

    apiFetch(
      `/api/users/profile/${encodeURIComponent(userId)}/groups`,
      { token }
    )
      .then((data) => {
        if (active) setGroups(data.groups || []);
      })
      .catch(() => {
        if (active) {
          setGroupsError("Couldn't load common groups.");
        }
      })
      .finally(() => {
        if (active) setGroupsLoading(false);
      });

    if (room?.name) {
      apiFetch(
        `/api/messages/getMessages/${encodeURIComponent(room.name)}`,
        { token }
      )
        .then((data) => {
          if (active) {
            setMessages(
              data.filter(
                (message) =>
                  String(message.userId) === String(userId) &&
                  !message.deleted
              )
            );
          }
        })
        .catch(() => {
          if (active) {
            setMediaError("Couldn't load shared items.");
          }
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    } else {
      setLoading(false);
    }

    return () => {
      active = false;
    };
  }, [userId, token, room?.name, cached]);

  /* Shared media */
  const media = useMemo(
    () =>
      messages.filter((item) =>
        item.attachment?.mimeType?.startsWith("image/")
      ),
    [messages]
  );

  /* Shared documents */
  const documents = useMemo(
    () =>
      messages.filter(
        (item) =>
          item.attachment?.id &&
          !item.attachment.mimeType?.startsWith("image/")
      ),
    [messages]
  );

  /* Shared links */
  const links = useMemo(
    () =>
      messages.flatMap((item) =>
        (item.text?.match(/https?:\/\/[^\s<>]+/gi) || []).map(
          (url) => ({
            id: item._id,
            url,
          })
        )
      ),
    [messages]
  );

  /* Stored files */
  const stored = useMemo(
    () =>
      messages.filter(
        (item) => item.attachment?.id || item.voice?.id
      ),
    [messages]
  );

  /* Remove item for current user */
  const removeForMe = async (item) => {
    setBusy(true);

    try {
      await apiFetch(
        `/api/messages/${encodeURIComponent(item._id)}/hide`,
        {
          method: "POST",
          token,
        }
      );

      if (item.attachment?.id || item.voice?.id) await removeCachedAttachment(viewer?.id, item.attachment?.id || item.voice?.id).catch(() => notify.error("The message was removed, but its downloaded copy couldn't be removed from this device."));

      setMessages((previous) =>
        previous.filter(
          (message) => message._id !== item._id
        )
      );
    } catch (err) {
      notify.fail(err, "Couldn't remove this item.");
    } finally {
      setBusy(false);
    }
  };

  /* Block / unblock */
  const toggleBlock = async () => {
    if (!profile || profile.isDeleted) return;

    setBusy(true);

    try {
      const data = await apiFetch(
        `/api/users/blocked/${encodeURIComponent(userId)}`,
        {
          method: "POST",
          token,
        }
      );

      onViewerChange?.(data.user);
    } catch (err) {
      notify.fail(err, "Couldn't update blocking.");
    } finally {
      setBusy(false);
    }
  };

  const tabs = [
    {
      key: "media",
      label: "Media",
      count: media.length,
    },
    {
      key: "links",
      label: "Links",
      count: links.length,
    },
    {
      key: "docs",
      label: "Docs",
      count: documents.length,
    },
  ];

  return (
    <div
      className="
        scroll-thin min-h-0 min-w-0 flex-1
        overflow-y-auto bg-fog-50 px-3 pt-4
        pb-[calc(var(--safe-bottom,0px)+1rem)]
        text-ink-900 dark:bg-coal dark:text-white
        sm:px-6 sm:pt-6
      "
    >
      <main className="mx-auto w-full max-w-xl space-y-4 sm:space-y-5">

        {/* =========================
            PROFILE CARD
        ========================== */}

        <section className={`${card} p-4 sm:p-5`}>

          <div className="flex min-w-0 items-center gap-4">

            {/* Avatar */}
            <div
              className="
                flex h-16 w-16 shrink-0 items-center
                justify-center overflow-hidden rounded-2xl
                bg-fog-100 dark:bg-white/5
                sm:h-[76px] sm:w-[76px]
                [&_img]:!rounded-2xl
                [&>div]:!rounded-2xl
              "
            >
              <Avatar
                avatar={profile?.avatar}
                size={76}
              />
            </div>

            {/* Identity */}
            <div className="min-w-0 flex-1 space-y-1">
              <h2 className="break-words font-display text-xl font-bold tracking-tight sm:text-2xl">
                {profile?.displayName ||
                  profile?.username ||
                  "Profile"}
              </h2>

              {profile?.username && (
                <p className="break-all text-sm font-medium text-iris-600 dark:text-iris-300">
                  @{profile.username}
                </p>
              )}
            </div>
          </div>

          {/* About */}
          <div className={`${divider} mt-4 pt-4`}>
            <p className="mb-1.5 text-xs font-medium text-ink-500 dark:text-neutral-400">
              About me
            </p>

            <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-ink-700 dark:text-neutral-200">
              {profile?.bio || "No bio added yet."}
            </p>
          </div>

          {error && (
            <div
              role="alert"
              className="mt-3 flex items-start gap-2 rounded-xl bg-red-500/5 p-3 text-xs text-red-600 dark:text-red-400"
            >
              <FiAlertCircle
                size={16}
                className="shrink-0"
              />
              <span>{error}</span>
            </div>
          )}
        </section>

        {/* =========================
            SHARED CONTENT
        ========================== */}

        <section className={`${card} p-3 sm:p-4`}>

          {/* Tabs */}
          <div
            role="tablist"
            aria-label="Shared content"
            className="flex gap-1 rounded-xl bg-fog-100 p-1 dark:bg-white/5"
          >
            {tabs.map(({ key, label, count }) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={section === key}
                onClick={() => setSection(key)}
                className={`
                  flex min-w-0 flex-1 items-center
                  justify-center gap-1.5 rounded-lg
                  px-2 py-2 text-xs font-semibold
                  transition sm:text-sm
                  ${
                    section === key
                      ? "bg-white text-iris-600 dark:bg-white/10 dark:text-iris-300"
                      : "text-ink-500 hover:text-ink-900 dark:text-neutral-400 dark:hover:text-white"
                  }
                `}
              >
                {label}

                {!loading && !mediaError && (
                  <span
                    className={`
                      rounded-md px-1.5 py-0.5 text-[10px]
                      ${
                        section === key
                          ? "bg-iris-500/10 text-iris-600 dark:text-iris-300"
                          : "bg-fog-200 text-ink-500 dark:bg-white/5 dark:text-neutral-400"
                      }
                    `}
                  >
                    {count}
                  </span>
                )}
              </button>
            ))}
          </div>

          {/* Shared content body */}
          <div role="tabpanel" className="mt-3">

            {loading ? (
              <div
                role="status"
                className="grid grid-cols-2 gap-2 sm:grid-cols-3"
              >
                {[0, 1, 2].map((item) => (
                  <div
                    key={item}
                    className="aspect-square animate-pulse rounded-xl bg-fog-100 dark:bg-white/5"
                  />
                ))}

                <span className="sr-only">
                  Loading shared items
                </span>
              </div>
            ) : mediaError ? (
              <p
                role="alert"
                className="px-2 py-4 text-sm text-red-500"
              >
                {mediaError}
              </p>
            ) : section === "media" ? (

              /* Media gallery */
              media.length ? (
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {media.map((item) => (
                    <div
                      key={item._id}
                      className="min-w-0 overflow-hidden rounded-xl"
                    >
                      <AttachmentMessage
                        attachment={item.attachment}
                        token={token}
                        accountId={viewer?.id}
                        mine={false}
                        compact
                        onForward={() => onForward(item)}
                        onDelete={() => removeForMe(item)}
                      />
                    </div>
                  ))}
                </div>
              ) : (
                <EmptyState
                  icon={FiImage}
                  text="No shared images yet."
                />
              )

            ) : section === "docs" ? (

              /* Documents */
              documents.length ? (
                <div className="space-y-2">
                  {documents.map((item) => (
                    <div
                      key={item._id}
                      className="min-w-0 overflow-hidden rounded-xl"
                    >
                      <AttachmentMessage
                        attachment={item.attachment}
                        token={token}
                        accountId={viewer?.id}
                        mine={false}
                      />
                    </div>
                  ))}
                </div>
              ) : (
                <EmptyState
                  icon={FiFileText}
                  text="No shared documents yet."
                />
              )

            ) : (

              /* Links */
              links.length ? (
                <ul className="space-y-1">
                  {links.map((item, index) => (
                    <li key={`${item.id}-${index}`}>
                      <a
                        href={item.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="
                          flex min-w-0 items-center gap-3
                          rounded-xl p-2 transition
                          hover:bg-fog-100
                          dark:hover:bg-white/5
                        "
                      >
                        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-fog-100 text-iris-600 dark:bg-white/5 dark:text-iris-300">
                          <FiLink size={17} />
                        </span>

                        <span className="min-w-0 flex-1 break-all text-xs font-medium text-iris-600 dark:text-iris-300 sm:text-sm">
                          {item.url}
                        </span>

                        <FiChevronRight
                          size={16}
                          className="shrink-0 text-ink-400"
                        />
                      </a>
                    </li>
                  ))}
                </ul>
              ) : (
                <EmptyState
                  icon={FiLink}
                  text="No shared links yet."
                />
              )
            )}
          </div>

          {/* =========================
              STORAGE MANAGEMENT
          ========================== */}

          <div className={`${divider} mt-3 pt-2`}>

            <button
              type="button"
              aria-expanded={storageOpen}
              onClick={() =>
                setStorageOpen((previous) => !previous)
              }
              className="
                flex w-full items-center gap-3
                rounded-xl px-2 py-2 text-left
                transition hover:bg-fog-100
                dark:hover:bg-white/5
              "
            >
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-fog-100 text-iris-600 dark:bg-white/5 dark:text-iris-300">
                <FiHardDrive size={18} />
              </span>

              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold">
                  Manage storage
                </span>

                <span className={`mt-0.5 block ${muted}`}>
                  {loading
                    ? "Loading items…"
                    : mediaError
                    ? "Storage unavailable"
                    : `${stored.length} shared ${
                        stored.length === 1 ? "item" : "items"
                      }`}
                </span>
              </span>

              <FiChevronDown
                size={17}
                className={`
                  shrink-0 text-ink-400
                  transition-transform duration-200
                  ${storageOpen ? "rotate-180" : ""}
                `}
              />
            </button>

            {storageOpen && (
              <div className="space-y-3 px-2 pb-2 pt-3">

                <p className={muted}>
                  Remove items from your view. This does not
                  erase the other person's copy or files
                  saved to your phone.
                </p>

                {loading ? (
                  <p className={muted}>
                    Loading storage…
                  </p>
                ) : mediaError ? (
                  <p role="alert" className="text-xs text-red-500">
                    {mediaError}
                  </p>
                ) : stored.length ? (
                  <div className="space-y-2">
                    {stored.map((item) => (
                      <div
                        key={item._id}
                        className="flex items-center gap-3 rounded-xl bg-fog-50 p-2.5 dark:bg-white/5"
                      >
                        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-fog-100 text-ink-500 dark:bg-white/5 dark:text-neutral-400">
                          {item.attachment ? (
                            <FiFileText size={17} />
                          ) : (
                            <FiMessageSquare size={17} />
                          )}
                        </span>

                        <span className="min-w-0 flex-1 text-xs font-medium sm:text-sm">
                          <span className="block truncate">{item.attachment?.name || "Voice message"}</span>
                          {item.attachment?.id && cachedAttachment(viewer?.id, item.attachment.id) && <span className={`${muted} block`}>Downloaded on this device</span>}
                        </span>

                        <button
                          type="button"
                          disabled={busy}
                          aria-label={`Remove ${
                            item.attachment?.name ||
                            "voice message"
                          } for me`}
                          onClick={() => {
                            if (
                              window.confirm(
                                "Remove this item from your view?"
                              )
                            ) {
                              removeForMe(item);
                            }
                          }}
                          className="
                            grid h-9 w-9 shrink-0
                            place-items-center rounded-lg
                            text-red-500 transition
                            hover:bg-red-500/10
                            disabled:opacity-50
                          "
                        >
                          <FiTrash2 size={16} />
                        </button>
                      </div>
                    ))}
                  </div>
                ) : (
                  <EmptyState
                    icon={FiHardDrive}
                    text="No shared files or voice messages."
                  />
                )}
              </div>
            )}
          </div>
        </section>

        {/* =========================
            CHAT SETTINGS
        ========================== */}

        <section className="space-y-2">

          <p className="px-1 text-sm leading-relaxed text-ink-500 dark:text-neutral-400">
            Manage your conversation and notifications.
          </p>

          <div className={`${card} p-1.5 sm:p-2`}>

            <label className="flex items-center gap-3 rounded-xl px-2.5 py-2.5 sm:px-3">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-fog-100 text-iris-600 dark:bg-white/5 dark:text-iris-300">
                {room?.muted ? <FiBellOff size={18} /> : <FiBell size={18} />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold">Notifications</span>
                <span className={`mt-0.5 block ${muted}`}>{room?.muted ? "Muted" : "On"}</span>
              </span>
              <input
                type="checkbox"
                role="switch"
                aria-label="Chat notifications"
                checked={Boolean(room && !room.muted)}
                disabled={!room}
                onChange={() => onMute(room)}
                className="peer sr-only"
              />
              <span aria-hidden="true" className="relative h-6 w-11 shrink-0 rounded-full bg-fog-200 transition peer-checked:bg-iris-600 peer-focus-visible:ring-2 peer-focus-visible:ring-iris-500 peer-disabled:opacity-50 dark:bg-white/20 after:absolute after:left-0.5 after:top-0.5 after:h-5 after:w-5 after:rounded-full after:bg-white after:shadow after:transition-transform peer-checked:after:translate-x-5" />
            </label>

            <div className={`${divider} mx-3`} />

            <SettingRow
              icon={FiTrash2}
              label="Clear chat"
              description="Clear messages for you, keeping this chat in your list."
              disabled={!room}
              onClick={() => onClearChat(room)}
            />

            <div className={`${divider} mx-3`} />

            <SettingRow
              icon={FiTrash2}
              label="Delete chat"
              description="Remove this chat and its history from your list."
              disabled={!room}
              onClick={() => onDeleteChat(room)}
            />

            <div className={`${divider} mx-3`} />

            <SettingRow
              icon={FiSlash}
              label={blocked ? "Unblock user" : "Block user"}
              disabled={
                busy ||
                !profile ||
                profile.isDeleted ||
                String(viewer?.id) === String(userId)
              }
              onClick={toggleBlock}
              danger={!blocked}
            />

            {!room && (
              <p className={`px-3 pb-2 pt-2 ${muted}`}>
                Start a direct chat to use chat settings.
              </p>
            )}
          </div>
        </section>

        {/* =========================
            GROUPS IN COMMON
        ========================== */}

        <section className={`${card} p-3 sm:p-4`}>

          <div className="flex items-center gap-3">

            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-fog-100 text-iris-600 dark:bg-white/5 dark:text-iris-300">
              <FiUsers size={18} />
            </span>

            <h3 className="min-w-0 flex-1 text-sm font-semibold">
              Groups in common
            </h3>

            {!groupsLoading && !groupsError && (
              <span className="rounded-lg bg-fog-100 px-2.5 py-1 text-xs font-medium text-ink-500 dark:bg-white/5 dark:text-neutral-400">
                {groups.length}{" "}
                {groups.length === 1 ? "group" : "groups"}
              </span>
            )}
          </div>

          <div className={`${divider} mt-3 pt-2`}>

            {groupsLoading ? (
              <p
                role="status"
                className="px-2 py-3 text-sm text-ink-500 dark:text-neutral-400"
              >
                Loading groups…
              </p>
            ) : groupsError ? (
              <p
                role="alert"
                className="px-2 py-3 text-sm text-red-500"
              >
                {groupsError}
              </p>
            ) : groups.length ? (
              <ul className="space-y-1">
                {groups.map((group) => (
                  <li key={group.name}>
                    <button
                      type="button"
                      disabled={Boolean(openingGroup)}
                      onClick={async () => {
                        setOpeningGroup(group.name);
                        try {
                          await apiFetch(`/api/rooms/${encodeURIComponent(group.name)}/details`, { token });
                          const target = (rooms || []).find((item) => item.name === group.name) || { name: group.name };
                          onOpenGroup(target);
                          onBack();
                        } catch (err) {
                          notify.fail(err, "Couldn't open this group. Check that you are still a member.");
                        } finally {
                          setOpeningGroup("");
                        }
                      }}
                      className="
                        group flex w-full items-center
                        gap-3 rounded-xl px-2 py-2
                        text-left transition
                        hover:bg-fog-100
                        dark:hover:bg-white/5
                        disabled:opacity-50
                      "
                    >
                      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-fog-100 text-iris-600 dark:bg-white/5 dark:text-iris-300">
                        <FiHash size={17} />
                      </span>

                      <span className="min-w-0 flex-1 truncate text-sm font-medium">
                        {group.name}{openingGroup === group.name ? " · Opening…" : ""}
                      </span>

                      <FiChevronRight
                        size={16}
                        className="
                          shrink-0 text-ink-400
                          transition-transform
                          group-hover:translate-x-0.5
                          dark:text-neutral-500
                        "
                      />
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState
                icon={FiUsers}
                text="No groups in common."
              />
            )}
          </div>
        </section>

      </main>
    </div>
  );
}
