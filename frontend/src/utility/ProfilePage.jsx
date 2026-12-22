import { useState } from "react";
import { FiSave, FiCheck, FiEye, FiAlertCircle } from "react-icons/fi";
import { notify } from "../lib/notify";
import { apiFetch } from "../lib/api";
import { AVATARS, getAvatar } from "../lib/avatars";
import Avatar from "./Avatar";

const BIO_MAX = 180;
const NAME_MAX = 40;

const fieldClass =
  "w-full rounded-xl border border-fog-300 bg-white px-4 py-3 text-base text-ink-900 outline-none transition placeholder:text-ink-600/55 focus:border-iris-500 focus:ring-4 focus:ring-iris-500/20 dark:border-white/15 dark:bg-coal-raised dark:text-white dark:placeholder:text-neutral-300/50";

const fieldErrorClass =
  "w-full rounded-xl border border-red-500 bg-white px-4 py-3 text-base text-ink-900 outline-none transition placeholder:text-ink-600/55 focus:border-red-500 focus:ring-4 focus:ring-red-500/20 dark:bg-coal-raised dark:text-white dark:placeholder:text-neutral-300/50";

function Field({ label, hint, error, children, right }) {
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between">
        <label className="text-sm font-semibold text-ink-900 dark:text-white">{label}</label>
        {right}
      </div>
      {children}
      {error ? (
        <p role="alert" className="mt-1.5 flex items-center gap-1.5 text-xs font-semibold text-red-600 dark:text-red-400">
          <FiAlertCircle className="shrink-0" /> {error}
        </p>
      ) : (
        hint && <p className="mt-1.5 text-xs text-ink-600/75 dark:text-neutral-300/75">{hint}</p>
      )}
    </div>
  );
}

function ProfilePage({ user, token, onSave, onBack }) {
  const initial = {
    displayName: user.displayName || user.username,
    username: user.username,
    email: user.email || "",
    bio: user.bio || "",
    avatar: user.avatar || "",
  };
  const [form, setForm] = useState(initial);
  const [notificationSettings, setNotificationSettings] = useState({
    enabled: user.notificationSettings?.enabled !== false,
    direct: user.notificationSettings?.direct !== false,
    rooms: user.notificationSettings?.rooms !== false,
  });
  const [busy, setBusy] = useState(false);
  const [showAvatarChoices, setShowAvatarChoices] = useState(false);
  const [serverError, setServerError] = useState({}); // field -> message from the server (e.g. username taken)

  const set = (key) => (value) => {
    setForm((previous) => ({ ...previous, [key]: value }));
    setServerError((previous) => (previous[key] ? { ...previous, [key]: undefined } : previous));
  };
  const initialNotifications = JSON.stringify({ enabled: user.notificationSettings?.enabled !== false, direct: user.notificationSettings?.direct !== false, rooms: user.notificationSettings?.rooms !== false });
  const changed = Object.keys(initial).some((key) => form[key].trim() !== initial[key]) || JSON.stringify(notificationSettings) !== initialNotifications;
  const valid = form.displayName.trim().length > 0 && /^[a-zA-Z0-9_]{3,24}$/.test(form.username.trim()) && /^\S+@\S+\.\S+$/.test(form.email.trim());
  const picked = getAvatar(form.avatar);

  // Show what's wrong right next to the field, not only after pressing Save.
  const nameError = form.displayName.length > 0 && !form.displayName.trim() ? "Name can't be empty." : "";
  const usernameError =
    serverError.username ||
    (form.username.trim() && !/^[a-zA-Z0-9_]{3,24}$/.test(form.username.trim())
      ? "Use 3–24 letters, numbers, or underscores."
      : "");

  const save = async (event) => {
    event.preventDefault();
    setBusy(true);

    // Optimistic update: show the new avatar/name everywhere immediately instead of
    // waiting for a slow server round-trip (e.g. a free-tier server waking up).
    const previousUser = user;
    const optimisticUser = {
      ...user,
      displayName: form.displayName.trim(),
      username: form.username.trim().toLowerCase(),
      email: form.email.trim().toLowerCase(),
      bio: form.bio.trim(),
      avatar: form.avatar,
      notificationSettings,
    };
    onSave(optimisticUser);

    try {
      const data = await apiFetch("/api/users/me", {
        method: "PATCH",
        token,
        body: {
          displayName: form.displayName.trim(),
          username: form.username.trim(),
          email: form.email.trim(),
          bio: form.bio.trim(),
          avatar: form.avatar,
          notificationSettings,
        },
      });
      // An outdated backend ignores the new fields and replies without them.
      if ((data.user.avatar || "") !== form.avatar.trim() || (data.user.bio || "") !== form.bio.trim()) {
        throw new Error("The server didn't save your changes – it's still running the old backend. Redeploy the updated backend, then try again.");
      }
      onSave(data.user); // replace the optimistic copy with what the server confirmed
      notify.success("Your changes are saved.", { title: "Profile updated" });
      onBack();
    } catch (error) {
      onSave(previousUser); // roll back so the UI matches what's really saved
      if (error.status === 409) setServerError({ username: error.message }); // username already taken
      notify.fail(error, "Couldn't update your profile.", {
        title: error.status === 409 ? "Username taken" : undefined,
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="scroll-thin page-pad flex-1 overflow-y-auto bg-fog-50 p-4 dark:bg-coal sm:p-8">
      <form onSubmit={save} className="mx-auto w-full max-w-2xl space-y-5">
        {/* Header card: big avatar + current identity */}
        <section className="overflow-hidden rounded-2xl border border-fog-300 bg-white shadow-sm dark:border-white/15 dark:bg-coal">
          <div
            className="h-10 transition-colors duration-300"
            style={{ background: picked ? `linear-gradient(135deg, ${picked.bg}, #3e49a6)` : "linear-gradient(135deg,#7487ff,#3e49a6)" }}
          />
          <div className="flex items-end gap-5 px-5 pb-5">
            <Avatar
              name={form.username}
              avatar={form.avatar}
              size={88}
              className="-mt-11 ring-4 ring-white dark:ring-coal"
            />
            <div className="min-w-0 pb-1 mb-1">
              <p className="truncate font-display text-3xl font-bold text-ink-900 dark:text-white capitalize">
                {form.displayName.trim() || "Your name"}
              </p>
              <span className="inline-block max-w-full truncate rounded-full bg-iris-500/10 px-2.5 py-0.5 text-xs font-semibold text-iris-600 dark:bg-iris-500/15 dark:text-iris-300">
                @{form.username.trim() || "username"}
              </span>
            </div>
          </div>
        </section>

        <section className="space-y-3 rounded-2xl border border-fog-300 bg-white p-5 dark:border-white/15 dark:bg-coal">
          <div>
            <h2 className="text-sm font-semibold text-ink-900 dark:text-white">Notifications</h2>
            <p className="mt-1 text-xs text-ink-600/75 dark:text-neutral-300/75">Push notifications never show message text on your lock screen.</p>
          </div>
          {[
            ["enabled", "Enable notifications", "Receive new-message alerts."],
            ["direct", "Direct messages", "Alerts for one-to-one conversations."],
            ["rooms", "Rooms", "Alerts for group and private rooms."],
          ].map(([key, label, hint]) => (
            <label key={key} className="flex cursor-pointer items-center justify-between gap-4 rounded-xl border border-fog-200 px-3.5 py-3 dark:border-white/10">
              <span><span className="block text-sm font-semibold text-ink-900 dark:text-white">{label}</span><span className="block text-xs text-ink-600/75 dark:text-neutral-300/75">{hint}</span></span>
              <input type="checkbox" checked={notificationSettings[key]} disabled={key !== "enabled" && !notificationSettings.enabled} onChange={(event) => setNotificationSettings((previous) => ({ ...previous, [key]: event.target.checked }))} className="h-5 w-5 accent-[#4f63f6]" />
            </label>
          ))}
        </section>

        {/* Avatar picker */}
        <section className="rounded-2xl border border-fog-300 bg-white p-5 dark:border-white/15 dark:bg-coal">
          <h2 className="text-sm font-semibold text-ink-900 dark:text-white">Choose your avatar</h2>
          <div className="mt-3 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2"><Avatar name={picked?.label || "Default"} avatar={form.avatar} size={36} /><span className="text-xs text-ink-600 dark:text-neutral-300">{picked?.label || "No avatar selected"}</span></div>
            <button type="button" onClick={() => setShowAvatarChoices((visible) => !visible)} className="rounded-lg bg-iris-500/10 px-3 py-2 text-xs font-semibold text-iris-700 transition hover:bg-iris-500/20 dark:text-iris-300">{showAvatarChoices ? "Hide choices" : "Select avatar"}</button>
          </div>
          {showAvatarChoices && <div className="mt-4 grid grid-cols-4 gap-3 sm:grid-cols-6" role="radiogroup" aria-label="Avatar">
            {AVATARS.map((item) => {
              const selected = form.avatar === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  aria-label={item.label}
                  title={item.label}
                  onClick={() => set("avatar")(item.id)}
                  className={`relative mx-auto rounded-full p-1 transition active:scale-95 ${
                    selected
                      ? "bg-iris-500 shadow-lg shadow-iris-500/30"
                      : "bg-transparent hover:bg-fog-200 dark:hover:bg-white/10"
                  }`}
                >
                  <Avatar name={item.label} avatar={item.id} size={56} className="ring-2 ring-white dark:ring-coal" />
                  {selected && (
                    <span className="absolute -bottom-0.5 -right-0.5 grid h-5 w-5 place-items-center rounded-full bg-iris-600 text-white ring-2 ring-white dark:ring-coal">
                      <FiCheck size={12} strokeWidth={4} />
                    </span>
                  )}
                </button>
              );
            })}
          </div>}
        </section>

        {/* Details */}
        <section className="space-y-5 rounded-2xl border border-fog-300 bg-white p-5 dark:border-white/15 dark:bg-coal">
          <Field label="Name" hint="Shown next to your messages." error={nameError}>
            <input
              maxLength={NAME_MAX}
              value={form.displayName}
              onChange={(e) => set("displayName")(e.target.value)}
              placeholder="Your name"
              className={nameError ? fieldErrorClass : fieldClass}
            />
          </Field>

          <Field label="Username" hint="3–24 letters, numbers, or underscores. Must be unique. People use it to message you." error={usernameError}>
            <div className="relative">
              <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 font-semibold text-ink-600/70 dark:text-neutral-300/70">@</span>
              <input
                maxLength={24}
                value={form.username}
                onChange={(e) => set("username")(e.target.value.replace(/\s/g, ""))}
                className={`${usernameError ? fieldErrorClass : fieldClass} pl-9`}
              />
            </div>
          </Field>

          <Field label="Recovery email" hint="Private. Used only to reset your password.">
            <input
              type="email"
              autoComplete="email"
              value={form.email}
              onChange={(e) => set("email")(e.target.value)}
              placeholder="you@example.com"
              className={fieldClass}
            />
          </Field>

          <Field
            label="Bio"
            right={
              <span className={`text-xs font-medium ${form.bio.length > BIO_MAX - 20 ? "text-ember-500" : "text-ink-600/70 dark:text-neutral-300/70"}`}>
                {form.bio.length}/{BIO_MAX}
              </span>
            }
          >
            <textarea
              rows={3}
              maxLength={BIO_MAX}
              value={form.bio}
              onChange={(e) => set("bio")(e.target.value)}
              placeholder="Tell people a little about yourself…"
              className={`${fieldClass} resize-none leading-relaxed`}
            />
          </Field>
        </section>

        <p className="flex items-center gap-2 text-xs text-ink-600/80 dark:text-neutral-300/80">
          <FiEye className="shrink-0" /> Other people can see your avatar, name, username and bio.
        </p>

        <div className="flex items-center gap-3 pb-6">
          <button
            disabled={busy || !changed || !valid}
            className="flex items-center gap-2 rounded-xl bg-iris-600 px-5 py-3 font-semibold text-white shadow-lg shadow-iris-600/25 transition hover:bg-iris-500 active:scale-[.98] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <FiSave /> {busy ? "Saving…" : "Save changes"}
          </button>
          {changed && !busy && (
            <button
              type="button"
              onClick={() => { setForm(initial); setNotificationSettings(JSON.parse(initialNotifications)); }}
              className="rounded-xl px-4 py-3 text-sm font-semibold text-ink-700 transition hover:bg-fog-200 dark:text-neutral-200 dark:hover:bg-white/10"
            >
              Reset
            </button>
          )}
        </div>
      </form>
    </div>
  );
}

export default ProfilePage;
