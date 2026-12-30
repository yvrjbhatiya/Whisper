import { useEffect, useState } from "react";
import { Capacitor, registerPlugin } from "@capacitor/core";
import { fieldClass, primaryBtn } from "./Modal";

const nativeLock = registerPlugin("AppLock");

export default function AppLockSettings() {
  const [settings, setSettings] = useState(null);
  const [enabled, setEnabled] = useState(false);
  const [minutes, setMinutes] = useState(0);
  const [biometrics, setBiometrics] = useState(false);
  const [secureWindow, setSecureWindow] = useState(false);
  const [gallery, setGallery] = useState(false);
  const [current, setCurrent] = useState("");
  const [pin, setPin] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState("");
  const android = Capacitor.getPlatform() === "android";
  useEffect(() => {
    if (!android) return;
    let active = true;
    nativeLock.settings().then((value) => {
      if (!active) return;
      setSettings(value); setEnabled(value.enabled); setMinutes(value.minutes);
      setBiometrics(value.biometrics); setSecureWindow(value.secureWindow);
      setGallery(value.gallery);
    }).catch(() => { if (active) setFeedback("App lock settings could not be opened."); });
    return () => { active = false; };
  }, [android]);
  if (!android) return <p className="text-sm">App lock and screen capture protection are available in the Android app.</p>;
  if (!settings) return <p role="status" className="text-sm">{feedback || "Opening app lock settings…"}</p>;
  const save = async (event) => {
    event.preventDefault();
    if (busy) return;
    if (enabled && (pin !== confirm || (!settings.enabled && !pin))) {
      setFeedback("Enter and confirm the PIN.");
      return;
    }
    setBusy(true);
    try {
      setSettings(await nativeLock.configure({ current, pin, disable: !enabled, minutes, biometrics, secureWindow, gallery }));
      setFeedback("Device privacy settings saved.");
    } catch (error) { setFeedback(error.message); }
    finally { setBusy(false); setCurrent(""); setPin(""); setConfirm(""); }
  };
  return <form className="space-y-3" onSubmit={save}>
    <fieldset className="space-y-3" disabled={busy}>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} /> Require an app PIN</label>
      {settings.enabled && <label className="block text-sm">Current PIN
        <input className={fieldClass} type="password" autoComplete="off" inputMode="numeric" minLength={6} maxLength={12}
          required value={current} onChange={(event) => setCurrent(event.target.value)} />
      </label>}
      {enabled && <>
        <label className="block text-sm">{settings.enabled ? "New PIN (optional)" : "Create PIN"}
          <input className={fieldClass} type="password" autoComplete="off" inputMode="numeric" pattern="[0-9]{6,12}" maxLength={12}
            required={!settings.enabled} value={pin} onChange={(event) => setPin(event.target.value)} />
        </label>
        <label className="block text-sm">Confirm new PIN
          <input className={fieldClass} type="password" autoComplete="off" inputMode="numeric" pattern="[0-9]{6,12}" maxLength={12}
            required={Boolean(pin)} value={confirm} onChange={(event) => setConfirm(event.target.value)} />
        </label>
        <label className="block text-sm">Lock after leaving Whisper
          <select className={fieldClass} value={minutes} onChange={(event) => setMinutes(Number(event.target.value))}>
            <option value={0}>Immediately</option>
            {[1, 5, 15, 30].map((value) => <option key={value} value={value}>{value} {value === 1 ? "minute" : "minutes"}</option>)}
          </select>
        </label>
        {settings.biometricSupported && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={biometrics}
          onChange={(event) => setBiometrics(event.target.checked)} /> Allow strong Android biometrics</label>}
      </>}
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={secureWindow}
        onChange={(event) => setSecureWindow(event.target.checked)} /> Block screen capture and recent-app previews</label>
      {settings.gallerySupported && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={gallery}
        onChange={(event) => setGallery(event.target.checked)} /> Save downloaded images to the gallery</label>}
      {enabled && <p className="text-xs">App lock also protects the recent-app preview and moves notification replies into Whisper. Keep your PIN somewhere safe.</p>}
      <button type="submit" className={primaryBtn}>Save app lock settings</button>
    </fieldset>
    {feedback && <p role="status" className="text-sm">{feedback}</p>}
  </form>;
}
