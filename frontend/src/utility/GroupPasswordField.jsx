import { useState } from "react";
import { FiEye, FiEyeOff } from "react-icons/fi";
import { fieldClass } from "./Modal";

export default function GroupPasswordField({ id, value, onChange, creating = false }) {
  const [visible, setVisible] = useState(false);
  const action = visible ? "Hide password" : "Show password";
  return (
    <div className="space-y-2">
      <label htmlFor={id} className="block text-sm font-semibold text-ink-700 dark:text-neutral-200">
        Group password
      </label>
      <div className="relative">
        <input
          id={id}
          type={visible ? "text" : "password"}
          required
          minLength={creating ? 6 : undefined}
          value={value}
          onChange={event => onChange(event.target.value)}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          placeholder={creating ? "At least 6 characters" : "Enter group password"}
          className={`${fieldClass} h-12 pr-12`}
        />
        <button
          type="button"
          aria-label={action}
          aria-controls={id}
          onMouseDown={event => event.preventDefault()}
          onClick={() => setVisible(show => !show)}
          className="absolute right-1 top-1/2 grid h-11 w-11 -translate-y-1/2 place-items-center rounded-lg text-ink-500 transition hover:bg-fog-200 dark:text-neutral-400 dark:hover:bg-white/10"
        >
          {visible ? <FiEyeOff size={18} /> : <FiEye size={18} />}
        </button>
      </div>
    </div>
  );
}
