import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, useIsPresent } from "framer-motion";
import SheetPanel from "./SheetPanel";
import {
  FiClock,
  FiActivity,
  FiUser,
  FiInfo,
  FiMessageCircle,
  FiUsers,
  FiEdit3,
  FiCheck,
  FiChevronRight,
  FiSearch,
  FiX,
} from "react-icons/fi";
import { usePreferences } from "../lib/useActions";
import { apiFetch } from "../lib/api";

const audiences = [
  ["everyone", "Everyone"],
  ["contacts", "My contacts"],
  ["except", "My contacts except…"],
  ["nobody", "Nobody"],
];
const online = [
  ["everyone", "Everyone in eligible chats"],
  ["lastSeen", "Same as last seen"],
];
const groups = [
  [
    "Visibility",
    [
      ["lastSeen", "Last seen", FiClock],
      ["online", "Online status", FiActivity],
      ["avatar", "Profile photo", FiUser],
      ["bio", "About", FiInfo],
    ],
  ],
  [
    "Interactions",
    [
      ["requests", "Message requests", FiMessageCircle],
      ["groups", "Group invitations", FiUsers],
    ],
  ],
];
const muted = "text-xs text-ink-500 dark:text-neutral-400";
const row =
  "flex min-h-[52px] w-full items-center gap-3 px-3 py-2.5 text-left transition hover:bg-fog-50 dark:hover:bg-white/5 disabled:opacity-50";
const icon = "shrink-0 text-ink-500 dark:text-neutral-400";
const primary =
  "min-h-11 w-full rounded-xl bg-iris-600 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50";

function Group({ title, children }) {
  return (
    <section className="space-y-2">
      <h3 className="px-1 text-xs font-medium text-iris-600 dark:text-iris-300">
        {title}
      </h3>
      <div className="overflow-hidden rounded-[14px] border border-fog-200 bg-white divide-y divide-fog-200 dark:border-white/10 dark:bg-coal-raised dark:divide-white/10">
        {children}
      </div>
    </section>
  );
}

function Sheet({ title, busy, onClose, children }) {
  const present = useIsPresent();
  const ref = useRef(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    if (!present) return;
    const previous = document.activeElement;
    ref.current?.focus({ preventScroll: true });
    const handle = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeRef.current();
      }
      if (e.key === "Tab") {
        const nodes = [
          ...ref.current.querySelectorAll(
            'button:not(:disabled), input:not(:disabled), [tabindex="0"]',
          ),
        ];
        if (!nodes.length) {
          e.preventDefault();
          return;
        }
        if (
          e.shiftKey &&
          (document.activeElement === nodes[0] ||
            document.activeElement === ref.current)
        ) {
          e.preventDefault();
          nodes.at(-1).focus();
        } else if (!e.shiftKey && document.activeElement === nodes.at(-1)) {
          e.preventDefault();
          nodes[0].focus();
        }
      }
    };
    document.addEventListener("keydown", handle);
    return () => {
      document.removeEventListener("keydown", handle);
      previous?.focus?.({ preventScroll: true });
    };
  }, [present]);
  return createPortal(
    <div inert={present ? undefined : ""} className="sheet-host fixed inset-0 z-[100] flex items-end justify-center sm:items-center sm:p-4">
      <div
        aria-hidden="true"
        onClick={onClose}
        className="absolute inset-0 bg-black/45"
      />
      <SheetPanel
        panelRef={ref}
        onClose={onClose}
        busy={busy}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="relative max-h-[85dvh] w-full max-w-md overflow-y-auto overscroll-contain rounded-t-3xl bg-white p-4 text-ink-900 outline-none dark:bg-coal-raised dark:text-white sm:rounded-2xl"
        style={{
          paddingBottom: "max(16px, env(safe-area-inset-bottom))",
        }}
      >
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="text-base font-semibold">{title}</h2>
          <button
            type="button"
            aria-label="Close"
            disabled={busy}
            onClick={onClose}
            className="grid h-9 w-9 place-items-center"
          >
            <FiX size={19} />
          </button>
        </div>
        {children}
      </SheetPanel>
    </div>,
    document.body,
  );
}

export default function PrivacyControls({ user, rooms = [], token, onSave }) {
  const switches = usePreferences("privacySettings", token, onSave);
  const privacy = user.privacySettings || {};
  const [active, setActive] = useState(null);
  const [selected, setSelected] = useState("");
  const [excluded, setExcluded] = useState([]);
  const [picking, setPicking] = useState(false);
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef(false);
  const contacts = useMemo(
    () => [
      ...new Map(
        rooms
          .filter(
            (r) =>
              r.isDirect &&
              r.peerId &&
              !r.peerDeleted &&
              !r.blockedByYou &&
              !r.blockedByPeer,
          )
          .map((r) => [String(r.peerId), r]),
      ).entries(),
    ],
    [rooms],
  );
  const choice = (key) =>
    privacy[key] ?? (key === "lastSeen" ? "contacts" : "everyone");
  const label = (key) =>
    (key === "online" ? online : audiences).find(
      ([v]) => v === choice(key),
    )?.[1] || choice(key);
  const open = (key, title) => {
    setActive({ key, title });
    setSelected(choice(key));
    setExcluded((privacy.except || []).map(String));
    setPicking(false);
    setSearch("");
    setError("");
  };
  const close = () => {
    if (!pending.current) {
      setActive(null);
      setPicking(false);
      setError("");
    }
  };
  const save = async (changes) => {
    if (pending.current) return false;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await apiFetch("/api/users/me", {
        method: "PATCH",
        token,
        body: { privacySettings: changes },
      });
      onSave(result.user, { privacySettings: changes });
      return true;
    } catch (e) {
      setError(e.message || "Couldn't save privacy settings.");
      return false;
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  const confirm = async () => {
    const changes = { [active.key]: selected };
    if (selected === "except") changes.except = excluded;
    if (await save(changes)) close();
  };
  return (
    <div className="min-w-0 space-y-5">
      {groups.map(([title, items]) => (
        <Group key={title} title={title}>
          {items.map(([key, name, Icon]) => (
            <button
              key={key}
              type="button"
              className={row}
              onClick={() => open(key, name)}
            >
              <Icon size={18} className={icon} />
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium">{name}</span>
                <span className={`block ${muted}`}>
                  {label(key)}
                  {choice(key) === "except"
                    ? ` (${privacy.except?.length || 0})`
                    : ""}
                </span>
              </span>
              <FiChevronRight size={15} className={icon} />
            </button>
          ))}
        </Group>
      ))}
      <Group title="Chat privacy">
        {[
          ["typing", "Typing indicators", FiEdit3],
          ["readReceipts", "Read receipts", FiCheck],
        ].map(([key, name, Icon]) => (
          <label key={key} className={`${row} cursor-pointer`}>
            <Icon size={18} className={icon} />
            <span className="flex-1 text-sm font-medium">{name}</span>
            <span className="relative shrink-0">
              <input
                type="checkbox"
                role="switch"
                checked={switches.checked(key, privacy[key] ?? true)}
                aria-busy={switches.busy(key)}
                onChange={(e) => switches.change(key, e.target.checked)}
                className="peer sr-only"
              />
              <span className="block h-[22px] w-10 rounded-full bg-fog-300 transition-colors peer-checked:bg-iris-600 peer-focus-visible:ring-2 peer-focus-visible:ring-iris-500 dark:bg-white/20" />
              <span className="pointer-events-none absolute left-[3px] top-[3px] h-4 w-4 rounded-full bg-white transition-transform peer-checked:translate-x-[18px]" />
            </span>
          </label>
        ))}
      </Group>
      {error && !active && (
        <p role="alert" className="text-xs text-red-500">
          {error}
        </p>
      )}
      <AnimatePresence initial={false}>{active && (
        <Sheet
          title={picking ? "Excluded contacts" : active.title}
          busy={busy}
          onClose={close}
        >
          {picking ? (
            <div className="space-y-3">
              <div className="flex items-center gap-2 rounded-xl bg-fog-100 px-3 dark:bg-white/5">
                <FiSearch className={icon} />
                <input
                  aria-label="Search contacts"
                  placeholder="Search contacts"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="min-w-0 flex-1 bg-transparent py-3 text-base outline-none"
                />
              </div>
              <p className={muted}>{excluded.length} selected</p>
              <div className="max-h-[38dvh] overflow-y-auto">
                {contacts
                  .filter(([, r]) =>
                    `${r.displayName || ""} ${r.peerUsername || ""}`
                      .toLowerCase()
                      .includes(search.toLowerCase()),
                  )
                  .map(([id, r]) => (
                    <label
                      key={id}
                      className="flex min-h-12 items-center gap-3 py-2"
                    >
                      <span className="min-w-0 flex-1 truncate text-sm">
                        {r.displayName || r.peerUsername || "Contact"}
                      </span>
                      <input
                        type="checkbox"
                        className="h-4 w-4 accent-iris-600"
                        checked={excluded.includes(id)}
                        onChange={(e) =>
                          setExcluded((old) =>
                            e.target.checked
                              ? [...old, id]
                              : old.filter((v) => v !== id),
                          )
                        }
                      />
                    </label>
                  ))}
                {!contacts.some(([, r]) =>
                  `${r.displayName || ""} ${r.peerUsername || ""}`
                    .toLowerCase()
                    .includes(search.toLowerCase()),
                ) && (
                  <p className={`${muted} py-4 text-center`}>
                    No matching contacts.
                  </p>
                )}
              </div>
              <button
                type="button"
                className={primary}
                onClick={() => {
                  setPicking(false);
                  setSearch("");
                }}
              >
                Done ({excluded.length})
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              <p className={muted}>
                {active.key === "online"
                  ? "Who can see when you are online?"
                  : "Choose your preferred audience."}
              </p>
              <fieldset disabled={busy} className="space-y-1">
                <legend className="sr-only">Audience</legend>
                {(active.key === "online" ? online : audiences).map(
                  ([value, text]) => (
                    <label
                      key={value}
                      className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-2 hover:bg-fog-50 dark:hover:bg-white/5"
                    >
                      <span className="flex-1 text-sm">{text}</span>
                      <input
                        type="radio"
                        name="privacy-audience"
                        value={value}
                        checked={selected === value}
                        onChange={() => setSelected(value)}
                        className="h-4 w-4 accent-iris-600"
                      />
                    </label>
                  ),
                )}
              </fieldset>
              {selected === "except" && (
                <>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setPicking(true)}
                    className="flex min-h-11 w-full items-center gap-2 rounded-xl bg-fog-50 px-3 text-left dark:bg-white/5"
                  >
                    <FiUsers size={18} className={icon} />
                    <span className="flex-1 text-sm">Excluded contacts</span>
                    <span className={muted}>{excluded.length}</span>
                    <FiChevronRight size={15} />
                  </button>
                  <p className={muted}>
                    Shared by all settings using My contacts except…
                  </p>
                </>
              )}
              {error && (
                <p role="alert" className="text-xs text-red-500">
                  {error}
                </p>
              )}
              <button
                type="button"
                disabled={busy}
                className={primary}
                onClick={confirm}
              >
                {busy ? "Saving…" : "Done"}
              </button>
            </div>
          )}
        </Sheet>
      )}</AnimatePresence>
    </div>
  );
}
