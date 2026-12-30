import { createContext, useContext, useState, useSyncExternalStore } from "react";
import { createActions } from "./actionState";
import { apiFetch } from "./api";
import { notify } from "./notify";

export const AccountActions = createContext(null);

export function useActions(shared, limit) {
  const [local] = useState(() => createActions(limit));
  const actions = shared || local;
  const pending = useSyncExternalStore(actions.subscribe, actions.snapshot);
  return { pending, run: actions.run, latest: actions.latest };
}

export function usePreferences(section, token, onSave) {
  const actions = useContext(AccountActions)?.[section];
  const { pending, latest } = useActions(actions);
  const id = key => section + "." + key;
  return {
    checked: (key, fallback) => pending.get(id(key))?.value ?? fallback,
    busy: key => pending.has(id(key)),
    change: (key, value) => latest(id(key), value, async desired => {
      const body = { [section]: { [key]: desired } };
      const result = await apiFetch("/api/users/me", { method: "PATCH", token, body });
      onSave(result.user, body);
    }, error => notify.fail(error, "Couldn't save this preference.")),
  };
}
