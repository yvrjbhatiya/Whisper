import { useState } from "react";
import { FiSave, FiCheck, FiEdit2, FiAlertCircle } from "react-icons/fi";
import { notify } from "../lib/notify";
import { apiFetch } from "../lib/api";
import { AVATARS, getAvatar } from "../lib/avatars";
import Avatar from "./Avatar";

const BIO_MAX = 180;
const NAME_MAX = 40;

const fieldClass =
  "w-full rounded-xl border border-fog-300 bg-fog-50 px-3 py-2.5 text-base text-ink-900 outline-none transition placeholder:text-ink-600/55 focus:border-iris-500 focus:ring-2 focus:ring-iris-500/20 dark:border-white/15 dark:bg-coal dark:text-white dark:placeholder:text-neutral-300/50";

const fieldErrorClass =
  "w-full rounded-xl border border-red-500 bg-fog-50 px-3 py-2.5 text-base text-ink-900 outline-none transition placeholder:text-ink-600/55 focus:border-red-500 focus:ring-2 focus:ring-red-500/20 dark:bg-coal dark:text-white dark:placeholder:text-neutral-300/50";

function Field({ label, hint, error, children, right }) {
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between">
        <label className="text-sm font-semibold text-ink-900 dark:text-white">
          {label}
        </label>
        {right}
      </div>
      {children}
      {error ? (
        <p
          role="alert"
          className="mt-1.5 flex items-center gap-1.5 text-xs font-semibold text-red-600 dark:text-red-400"
        >
          <FiAlertCircle className="shrink-0" /> {error}
        </p>
      ) : (
        hint && (
          <p className="mt-1.5 text-xs text-ink-600/75 dark:text-neutral-300/75">
            {hint}
          </p>
        )
      )}
    </div>
  );
}

function ProfilePage({ user, token, onSave, onBack }) {
  const initial = {
    displayName: user.displayName || user.username,
    username: user.username,
    bio: user.bio || "",
    avatar: user.avatar || "",
  };
  const [form, setForm] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [showAvatarChoices, setShowAvatarChoices] = useState(false);
  const [serverError, setServerError] = useState({}); // field -> message from the server (e.g. username taken)

  const set = (key) => (value) => {
    setForm((previous) => ({ ...previous, [key]: value }));
    setServerError((previous) =>
      previous[key] ? { ...previous, [key]: undefined } : previous,
    );
  };
  const changed = Object.keys(initial).some(
    (key) => form[key].trim() !== initial[key],
  );
  const valid =
    form.displayName.trim().length > 0 &&
    /^[a-zA-Z0-9_]{3,24}$/.test(form.username.trim());
  const picked = getAvatar(form.avatar);

  // Show what's wrong right next to the field, not only after pressing Save.
  const nameError =
    form.displayName.length > 0 && !form.displayName.trim()
      ? "Name can't be empty."
      : "";
  const usernameError =
    serverError.username ||
    (form.username.trim() && !/^[a-zA-Z0-9_]{3,24}$/.test(form.username.trim())
      ? "Use 3–24 letters, numbers, or underscores."
      : "");

  const save = async (event) => {
    event.preventDefault();
    if (busy || !changed || !valid) return;
    setBusy(true);

    // Optimistic update: show the new avatar/name everywhere immediately instead of
    // waiting for a slow server round-trip (e.g. a free-tier server waking up).
    const previousUser = user;
    const optimisticUser = {
      ...user,
      displayName: form.displayName.trim(),
      username: form.username.trim().toLowerCase(),
      email: user.email || "",
      bio: form.bio.trim(),
      avatar: form.avatar,
    };
    onSave(optimisticUser);

    try {
      const data = await apiFetch("/api/users/me", {
        method: "PATCH",
        token,
        body: {
          displayName: form.displayName.trim(),
          username: form.username.trim(),
          bio: form.bio.trim(),
          avatar: form.avatar,
        },
      });
      // An outdated backend ignores the new fields and replies without them.
      if (
        (data.user.avatar || "") !== form.avatar.trim() ||
        (data.user.bio || "") !== form.bio.trim()
      ) {
        throw new Error(
          "The server didn't save your changes – it's still running the old backend. Redeploy the updated backend, then try again.",
        );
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
    <div className="scroll-thin min-h-0 flex-1 overflow-y-auto bg-fog-50 min-w-0 px-3 pt-4 pb-[calc(var(--safe-bottom,0px)+1rem)] text-ink-900 dark:bg-coal dark:text-white sm:px-6 sm:pt-6">
      <form
        onSubmit={save}
        className="mx-auto w-full max-w-xl space-y-4 sm:space-y-5"
      >
        <section className="rounded-2xl border border-fog-200 bg-white p-4 dark:border-white/10 dark:bg-coal-raised sm:p-5">
          <div className="flex min-w-0 items-center gap-3">
            <div className="grid h-[68px] w-[68px] shrink-0 place-items-center overflow-hidden rounded-2xl [&_img]:!rounded-2xl [&>div]:!rounded-2xl">
              <Avatar
                name={form.username}
                avatar={form.avatar}
                size={68}
                className="!rounded-2xl"
              />
            </div>
            <div className="min-w-0 flex-1">
              <h2 className="break-words font-display text-xl font-bold tracking-tight">
                {form.displayName.trim() || "Your name"}
              </h2>
              <p className="mt-1 break-all text-sm text-iris-600 dark:text-iris-300">
                @{form.username.trim() || "username"}
              </p>
            </div>
            <button
              type="button"
              disabled={busy}
              aria-label="Choose avatar"
              aria-expanded={showAvatarChoices}
              onClick={() => setShowAvatarChoices((v) => !v)}
              className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-fog-100 text-iris-600 transition hover:bg-fog-200 disabled:opacity-50 dark:bg-white/5 dark:text-iris-300"
            >
              <FiEdit2 size={18} />
            </button>
          </div>
          {showAvatarChoices && (
            <div className="mt-4 border-t border-fog-200 pt-4 dark:border-white/10">
              <p className="text-sm font-semibold">Choose your avatar</p>
              <p className="mt-1 text-xs text-ink-500 dark:text-neutral-400">
                {picked?.label || "No avatar selected"}
              </p>
            </div>
          )}
          {showAvatarChoices && (
            <div
              className="mt-4 grid grid-cols-4 gap-2 sm:grid-cols-6"
              role="radiogroup"
              aria-label="Avatar"
            >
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
                    disabled={busy}
                    onClick={() => set("avatar")(item.id)}
                    className={`relative mx-auto rounded-full p-1 transition active:scale-95 ${
                      selected
                        ? "bg-iris-500"
                        : "bg-transparent hover:bg-fog-200 dark:hover:bg-white/10"
                    }`}
                  >
                    <Avatar
                      name={item.label}
                      avatar={item.id}
                      size={48}
                      className="ring-2 ring-white dark:ring-coal"
                    />
                    {selected && (
                      <span className="absolute -bottom-0.5 -right-0.5 grid h-5 w-5 place-items-center rounded-full bg-iris-600 text-white ring-2 ring-white dark:ring-coal">
                        <FiCheck size={12} strokeWidth={4} />
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* Details */}
        
        <section className="space-y-4 rounded-2xl border border-fog-200 bg-white p-4 dark:border-white/10 dark:bg-coal-raised sm:p-5">
          <Field
            label="Name"
            hint="Shown next to your messages."
            error={nameError}
          >
            <input
              disabled={busy}
              maxLength={NAME_MAX}
              value={form.displayName}
              onChange={(e) => set("displayName")(e.target.value)}
              placeholder="Your name"
              className={nameError ? fieldErrorClass : fieldClass}
            />
          </Field>

          <Field
            label="Username"
            hint="3–24 letters, numbers, or underscores. Must be unique."
            error={usernameError}
          >
            <div className="relative">
              <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 font-semibold text-ink-600/70 dark:text-neutral-300/70">
                @
              </span>
              <input
                disabled={busy}
                maxLength={24}
                value={form.username}
                onChange={(e) =>
                  set("username")(e.target.value.replace(/\s/g, ""))
                }
                className={`${usernameError ? fieldErrorClass : fieldClass} pl-9`}
              />
            </div>
          </Field>

          <Field
            label="Bio"
            right={
              <span
                className={`text-xs font-medium ${form.bio.length > BIO_MAX - 20 ? "text-ember-500" : "text-ink-600/70 dark:text-neutral-300/70"}`}
              >
                {form.bio.length}/{BIO_MAX}
              </span>
            }
          >
            <textarea
              rows={3}
              disabled={busy}
              maxLength={BIO_MAX}
              value={form.bio}
              onChange={(e) => set("bio")(e.target.value)}
              placeholder="Tell people a little about yourself…"
              className={`${fieldClass} resize-none leading-relaxed`}
            />
          </Field>
        </section>

        <div className="flex items-center gap-2 pb-4">
          <button
            disabled={busy || !changed || !valid}
            className="flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-iris-600 px-4 py-3 text-sm font-semibold text-white transition hover:bg-iris-500 active:scale-[.98] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <FiSave /> {busy ? "Saving…" : "Save changes"}
          </button>
          {changed && !busy && (
            <button
              type="button"
              onClick={() => {
                setForm(initial);
                setServerError({});
              }}
              className="order-first min-h-11 rounded-xl border border-fog-300 px-4 py-3 text-sm font-semibold dark:border-white/15 text-ink-700 transition hover:bg-fog-200 dark:text-neutral-200 dark:hover:bg-white/10"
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
