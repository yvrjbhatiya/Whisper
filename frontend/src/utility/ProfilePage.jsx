import { useLayoutEffect, useRef, useState } from "react";
import { FiCamera, FiSave, FiEye, FiEdit3 } from "react-icons/fi";
import { notify } from "../lib/notify";
import { apiFetch } from "../lib/api";
import { useAvatarSelection } from "../lib/useAvatarSelection";
import Avatar from "./Avatar";
import AvatarPicker from "./AvatarPicker";
import Modal from "./Modal";
const card =
  "overflow-hidden rounded-[14px] border border-fog-200 bg-white dark:border-white/10 dark:bg-coal-raised";
const muted = "text-xs text-ink-500 dark:text-neutral-400";
const heading = "px-1 text-xs font-medium text-iris-600 dark:text-iris-300";
const input =
  "min-w-0 w-full bg-transparent py-1 text-base outline-none focus-visible:ring-1 focus-visible:ring-iris-500 rounded";
export default function ProfilePage({ user, token, onSave, onBack }) {
  const initial = {
    displayName: user.displayName || user.username || "",
    username: user.username || "",
    bio: user.bio || "",
  };
  const [draft, setDraft] = useState({}),
    [busy, setBusy] = useState(false),
    [serverError, setServerError] = useState(""),
    [preview, setPreview] = useState(false);
  const avatarPicker = useAvatarSelection(user, token, onSave);
  const form = { ...initial, ...draft };
  const edits = useRef(0);
  useLayoutEffect(() => () => { edits.current++; }, []);
  const set = (key, value) => {
    edits.current++;
    setDraft((previous) => ({ ...previous, [key]: value }));
    if (key === "username") setServerError("");
  };
  const changed = Object.keys(initial).some(
    (key) => form[key].trim() !== initial[key],
  );
  const validName = !!form.displayName.trim(),
    validUsername = /^[a-zA-Z0-9_]{3,24}$/.test(form.username.trim());
  const save = async (event) => {
    event.preventDefault();
    if (busy || !changed || !validName || !validUsername) return;
    const revision = edits.current;
    const body = Object.fromEntries(Object.keys(draft)
      .filter(key => form[key].trim() !== initial[key])
      .map(key => [key, form[key].trim()]));
    setBusy(true);
    setServerError("");
    try {
      const data = await apiFetch("/api/users/me", {
        method: "PATCH",
        token,
        body,
      });
      if (Object.hasOwn(body, "bio") && (data.user.bio || "") !== body.bio)
        throw new Error(
          "The server didn't save your bio. Check the backend deployment.",
        );
      onSave(data.user, body);
      if (revision === edits.current) onBack();
      else setDraft(current => Object.fromEntries(Object.entries(current)
        .filter(([key, value]) => value !== draft[key])));
    } catch (error) {
      if (error.status === 409 && revision === edits.current) setServerError(error.message);
      notify.fail(error, "Couldn't update your profile.", {
        title: error.status === 409 ? "Username taken" : undefined,
      });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="scroll-thin min-h-0 min-w-0 flex-1 overflow-y-auto bg-fog-50 page-content text-ink-900 dark:bg-coal dark:text-white">
      <form onSubmit={save} className="mx-auto w-full max-w-xl space-y-5">
        <div className="flex flex-col items-center gap-3 py-3">
          <button
            type="button"
            disabled={avatarPicker.saving}
            aria-label="Choose avatar"
            onClick={() => avatarPicker.setOpen(true)}
            className="relative h-[88px] w-[88px] rounded-full disabled:opacity-50"
          >
            <Avatar avatar={avatarPicker.avatar} size="100%" />
            <span className="absolute bottom-0 right-0 grid h-7 w-7 place-items-center rounded-full bg-iris-600 text-white">
              <FiCamera size={14} />
            </span>
          </button>
          <button
            type="button"
            disabled={avatarPicker.saving}
            onClick={() => avatarPicker.setOpen(true)}
            className="text-sm font-medium text-iris-600 dark:text-iris-300"
          >
            Change profile photo
          </button>
        </div>
        <section className="space-y-2">
          <h3 className={heading}>Personal information</h3>
          <div
            className={`${card} divide-y divide-fog-200 dark:divide-white/10`}
          >
            <label className="block p-3">
              <span className={muted}>Display name</span>
              <span className="flex items-center gap-3">
                <input
                  className={input}
                  maxLength={40}
                  value={form.displayName}
                  onChange={(e) => set("displayName", e.target.value)}
                  placeholder="Your name"
                />
                <FiEdit3 size={15} className="shrink-0 text-ink-400" />
              </span>
              {!validName && (
                <span className="text-xs text-red-500">
                  Name can't be empty.
                </span>
              )}
            </label>
            <label className="block p-3">
              <span className={muted}>Username</span>
              <span className="flex items-center gap-2">
                <span className={muted}>@</span>
                <input
                  className={input}
                  maxLength={24}
                  value={form.username}
                  onChange={(e) =>
                    set("username", e.target.value.replace(/\s/g, ""))
                  }
                />
                <FiEdit3 size={15} className="shrink-0 text-ink-400" />
              </span>
              {(serverError || !validUsername) && (
                <span role="alert" className="text-xs text-red-500">
                  {serverError || "Use 3–24 letters, numbers, or underscores."}
                </span>
              )}
            </label>
          </div>
        </section>
        <section className="space-y-2">
          <h3 className={heading}>About</h3>
          <div className={`${card} space-y-2 p-3`}>
            <textarea
              aria-label="Bio"
              rows={3}
              maxLength={180}
              className={`${input} resize-none`}
              value={form.bio}
              onChange={(e) => set("bio", e.target.value)}
              placeholder="Tell people about yourself…"
            />
            <p className={`text-right ${muted}`}>{form.bio.length}/180</p>
          </div>
          <p className={`px-1 ${muted}`}>
            Your profile information is visible according to your privacy
            settings.
          </p>
        </section>
        <button
          type="button"
          className={`${card} flex min-h-[52px] w-full items-center gap-3 px-3 text-left text-sm`}
          onClick={() => setPreview(true)}
        >
          <FiEye size={18} className="text-ink-500 dark:text-neutral-400" />
          Preview profile
        </button>
        <div className="flex gap-2 pb-4">
          {changed && (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setDraft({});
                setServerError("");
              }}
              className="rounded-xl border border-fog-200 px-4 text-sm dark:border-white/10"
            >
              Reset
            </button>
          )}
          <button
            type="submit"
            disabled={busy || !changed || !validName || !validUsername}
            className="flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-iris-600 px-4 text-sm font-semibold text-white disabled:opacity-50"
          >
            <FiSave size={16} />
            {busy ? "Saving…" : "Save changes"}
          </button>
        </div>
      </form>
      {preview && (
        <Modal title="Profile preview" onClose={() => setPreview(false)}>
          <div className="flex flex-col items-center gap-2 py-4 text-center">
            <Avatar avatar={avatarPicker.avatar} size={80} />
            <p className="break-all text-lg font-semibold">
              {form.displayName}
            </p>
            <p className={muted}>@{form.username}</p>
            <p className="whitespace-pre-wrap break-words text-sm">
              {form.bio || "No bio added."}
            </p>
            <p className={muted}>
              Actual visibility depends on your privacy settings.
            </p>
          </div>
        </Modal>
      )}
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
