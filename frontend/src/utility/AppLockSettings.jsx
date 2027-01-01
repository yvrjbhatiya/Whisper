import { useEffect, useState } from "react";
import { Capacitor, registerPlugin } from "@capacitor/core";

const device = registerPlugin("AppLock");

export default function DevicePrivacySettings() {
  const [settings, setSettings] = useState(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (Capacitor.getPlatform() !== "android") return;
    device.settings().then(setSettings).catch(() => setError("Could not read device privacy."));
  }, []);
  async function toggle(key) {
    if (!settings || saving) return;
    setSaving(true);
    setError("");
    try {
      setSettings(await device.configure({ ...settings, [key]: !settings[key] }));
    } catch { setError("Could not save device privacy."); }
    finally { setSaving(false); }
  }
  return <div className="space-y-2 text-sm">
    {settings && [["secureWindow", "Block screenshots and recent-app previews"],
      ...(settings.gallerySupported ? [["gallery", "Allow saving images to gallery"]] : [])].map(([key, label]) =>
        <label key={key} className="flex min-h-11 items-center justify-between gap-4">
          {label}<input type="checkbox" className="h-5 w-5 accent-iris-600" checked={settings[key]}
            disabled={saving} onChange={() => toggle(key)} />
        </label>)}
    {error && <p role="alert">{error}</p>}
  </div>;
}
