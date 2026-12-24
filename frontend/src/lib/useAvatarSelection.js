import { useState } from "react";
import { apiFetch } from "./api";
import { notify } from "./notify";

export function useAvatarSelection(user, token, onSave) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [preview, setPreview] = useState(null);
  const avatar = preview ?? user.avatar ?? "";
  const selectAvatar = async (id) => {
    setOpen(false);
    if (saving || id === (user.avatar || "")) return;
    setPreview(id);
    setSaving(true);
    try {
      const data = await apiFetch("/api/users/me", { method: "PATCH", token, body: { avatar: id } });
      if ((data.user?.avatar || "") !== id) throw new Error("The server couldn't save this avatar.");
      let session;
      try { session = JSON.parse(localStorage.getItem("whisperSession")); } catch { /* Session may be unavailable. */ }
      if (session?.user?.id && String(session.user.id) === String(user.id)) onSave(data.user);
    } catch (error) {
      notify.fail(error, "Couldn't update your avatar.");
    } finally {
      setPreview(null);
      setSaving(false);
    }
  };
  return { open, setOpen, saving, avatar, selectAvatar };
}
