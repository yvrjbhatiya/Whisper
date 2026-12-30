import { useActions, AccountActions } from "./useActions";
import { useContext, useState } from "react";
import { apiFetch } from "./api";
import { notify } from "./notify";

export function useAvatarSelection(user, token, onSave) {
  const [open, setOpen] = useState(false);
  const { pending, run } = useActions(useContext(AccountActions)?.avatar);
  const saving = pending.has("avatar");
  const avatar = pending.get("avatar")?.value ?? user.avatar ?? "";
  const selectAvatar = async (id) => {
    setOpen(false);
    if (saving || id === (user.avatar || "")) return;
    return run("avatar", async () => {
      try {
        const data = await apiFetch("/api/users/me", { method: "PATCH", token, body: { avatar: id } });
        if ((data.user?.avatar || "") !== id) throw new Error("The server couldn't save this avatar.");
        if (String(data.user?.id) === String(user.id)) onSave(data.user, { avatar: true });
      } catch (error) {
        notify.fail(error, "Couldn't update your avatar.");
      }
    }, id);
  };
  return { open, setOpen, saving, avatar, selectAvatar };
}
