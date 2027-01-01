import { useActions } from "../lib/useActions";
import { useEffect, useMemo, useRef, useState } from "react";
import EncryptionStatus, { ContactEncryptionStatus } from "./EncryptionStatus";
import EncryptionRow from "./EncryptionRow";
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
  FiAlertCircle,
  FiMessageSquare,
} from "react-icons/fi";

import { apiFetch } from "../lib/api";
import { loadMessageHistory } from "../lib/messageHistory";
import { notify } from "../lib/notify";
import { useConfirm } from "../lib/confirmation";
import { cachedAttachment, removeCachedAttachment } from "../lib/attachmentCache";
import Avatar from "./Avatar";
import RoomIcon from "./RoomIcon";
import AttachmentMessage from "./AttachmentMessage";

const card =
  "rounded-2xl border border-fog-200 bg-white dark:border-white/10 dark:bg-coal-raised";

const muted =
  "text-xs leading-relaxed text-ink-500 dark:text-neutral-400";

const divider =
  "border-t border-fog-200 dark:border-white/10";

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

function EmptyState({ text }) {
  return (
    <div className="px-3 py-4 text-center">
      <p className="text-xs text-ink-500 dark:text-neutral-400">
        {text}
      </p>
    </div>
  );
}

export default function ContactPage({
  verification,
  userId,
  token,
  viewer,
  cached,
  initialMessages,
  room,
  rooms,
  onViewerChange,
  onMute,
  onClearChat,
  onOpenGroup,
  onForward,
  onBack,
}) {
  const confirm = useConfirm();
  const [profile, setProfile] = useState(cached || null);
  const [messages, setMessages] = useState(() => (initialMessages || []).filter((message) => String(message.userId) === String(userId) && !message.deleted));
  const [groups, setGroups] = useState([]);

  const [error, setError] = useState("");
  const [groupsError, setGroupsError] = useState("");
  const [mediaError, setMediaError] = useState("");

  const [groupsLoading, setGroupsLoading] = useState(true);
  const [openingGroup, setOpeningGroup] = useState("");
  const [loading, setLoading] = useState(() => !initialMessages);
  const { run, pending } = useActions();

  const [section, setSection] = useState("media");
  const [storageOpen, setStorageOpen] = useState(false);
  const liveMessages = useRef(initialMessages);
  liveMessages.current = initialMessages;
  const [, setCacheVersion] = useState(0);

  useEffect(() => {
    const onCacheChange = () => setCacheVersion((version) => version + 1);
    window.addEventListener("whisper-attachment-cache", onCacheChange);
    return () => window.removeEventListener("whisper-attachment-cache", onCacheChange);
  }, []);

  const blocked = (viewer?.blockedUsers || []).some(
    (id) => String(id) === String(userId)
  );

  useEffect(() => {
    if (!initialMessages) return;
    setMessages((previous) => {
      const rows = new Map(previous.map((message) => [String(message._id), message]));
      for (const message of initialMessages) rows.set(String(message._id), message);
      return [...rows.values()].filter((message) => String(message.userId) === String(userId) && !message.deleted);
    });
    setLoading(false);
    setMediaError("");
  }, [initialMessages, userId]);

  useEffect(() => {
    let active = true;

    setProfile(cached || null);
    if (!initialMessages) setMessages([]);
    setGroups([]);
    setError("");
    setGroupsError("");
    setMediaError("");
    setGroupsLoading(true);
    setLoading(!initialMessages);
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
      loadMessageHistory(room.name, token, { shared: 1 })
        .then((data) => {
          if (active) {
            const rows = new Map(data.map((message) => [String(message._id), message]));
            for (const message of liveMessages.current || []) {
              if (message.room === room.name) rows.set(String(message._id), message);
            }
            setMessages(
              [...rows.values()].filter(
                (message) =>
                  String(message.userId) === String(userId) &&
                  !message.deleted
              )
            );
          }
        })
        .catch(() => {
          if (active && !liveMessages.current) {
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, token, room?.name]);

  const media = useMemo(
    () =>
      messages.filter((item) =>
        item.attachment?.mimeType?.startsWith("image/")
      ),
    [messages]
  );

  const documents = useMemo(
    () =>
      messages.filter(
        (item) =>
          item.attachment?.id &&
          !item.attachment.mimeType?.startsWith("image/")
      ),
    [messages]
  );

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

  const stored = useMemo(
    () =>
      messages.filter(
        (item) => item.attachment?.id || item.voice?.id
      ),
    [messages]
  );

  const removeForMe = (item) => run(item._id, async () => {

    try {
      await apiFetch(
        `/api/messages/${encodeURIComponent(item._id)}/hide`,
        {
          method: "POST",
          token,
        }
      );

      if (item.attachment?.id || item.voice?.id) await removeCachedAttachment(viewer?.id, item.attachment?.id || item.voice?.id).catch(() => notify.error("Message removed, but its download couldn't be removed."));

      setMessages((previous) =>
        previous.filter(
          (message) => message._id !== item._id
        )
      );
    } catch (err) {
      notify.fail(err, "Couldn't remove this item.");
    }
  });

  const toggleBlock = () => run(userId, async () => {
    if (!profile || profile.isDeleted) return;

    try {
      const data = await apiFetch(
        `/api/users/blocked/${encodeURIComponent(userId)}`,
        {
          method: "POST",
          body: { blocked: !blocked },
          token,
        }
      );

      onViewerChange?.(data.user, { blockedUsers: true });
    } catch (err) {
      notify.fail(err, "Couldn't update blocking.");
    }
  });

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
        overflow-y-auto bg-fog-50 page-content
        text-ink-900 dark:bg-coal dark:text-white
      "
    >
      <main className="mx-auto w-full max-w-xl page-stack">

        <section className={`${card} card-pad`}>

          <div className="identity-row">

            <div className="identity-avatar">
              <Avatar avatar={profile?.avatar} size="100%" />
            </div>

            <div className="min-w-0 flex-1 space-y-1">
              <h2 className="break-words font-display text-xl font-bold leading-tight tracking-tight sm:text-2xl">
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

          <div className={`${divider} mt-4 pt-4`}>
            <p className="mb-1.5 text-xs font-medium text-ink-500 dark:text-neutral-400">
              Bio
            </p>

            <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-ink-700 dark:text-neutral-200">
              {profile?.bio || "No bio added yet."}
            </p>
          </div>

          {(verification || room?.isDirect) && <div className={`${divider} mt-4 pt-4`}>
            {verification ? <ContactEncryptionStatus chat={verification} /> : <EncryptionStatus room={room} />}
          </div>}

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

        <section className={`${card} p-3 sm:p-4`}>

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
                  min-h-10 justify-center gap-1 rounded-lg px-1 py-2 text-xs font-semibold sm:gap-1.5 sm:px-2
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
                      rounded-md px-1.5 py-0.5 text-[0.625rem]
                      ${
                        section === key
                          ? "bg-iris-500/10 text-iris-600 dark:text-iris-300"
                          : "bg-fog-200 text-ink-500 dark:bg-white/5 dark:text-neutral-400"
                      }
                    `}
                  >
                    {count > 99 ? "99+" : count}
                  </span>
                )}
              </button>
            ))}
          </div>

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
                  text="No shared images yet."
                />
              )

            ) : section === "docs" ? (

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
                  text="No shared documents yet."
                />
              )

            ) : (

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
                  text="No shared links yet."
                />
              )
            )}
          </div>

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
                  Remove items for you. Others and files saved outside Whisper are unaffected.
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
                          disabled={pending.has(item._id)} aria-busy={pending.has(item._id)}
                          aria-label={`Remove ${
                            item.attachment?.name ||
                            "voice message"
                          } for me`}
                          onClick={async () => { if (await confirm({ title: "Remove item?", description: "Remove this item for you? The other person keeps their copy.", confirmLabel: "Remove item" })) removeForMe(item); }}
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
                    text="No shared files or voice messages."
                  />
                )}
              </div>
            )}
          </div>
        </section>

        <section className="space-y-2">

          <p className="px-1 text-sm leading-relaxed text-ink-500 dark:text-neutral-400">
            Chat settings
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

            {(verification || room?.isDirect) && <>
              <EncryptionRow chat={verification} settingRow={SettingRow}
                contactName={profile?.displayName || profile?.username || "Contact"} />
              <div className={`${divider} mx-3`} />
            </>}

            <SettingRow
              icon={FiTrash2}
              label="Clear chat"
              description="Clear messages; keep the chat."
              disabled={!room}
              onClick={() => onClearChat(room)}
            />

            <div className={`${divider} mx-3`} />

            <SettingRow
              icon={FiSlash}
              label={blocked ? "Unblock user" : "Block user"}
              disabled={
                pending.has(userId) ||
                !profile ||
                profile.isDeleted ||
                String(viewer?.id) === String(userId)
              }
              onClick={toggleBlock}
              danger={!blocked}
            />

            {!room && !verification && (
              <p className={`px-3 pb-2 pt-2 ${muted}`}>
                Start a chat to use these settings.
              </p>
            )}
          </div>
        </section>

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
                      <RoomIcon icon={group.icon} size={36} />

                      <span className="min-w-0 flex-1 truncate text-sm font-medium">
                        {group.displayName || group.name}{openingGroup === group.name ? " · Opening…" : ""}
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
