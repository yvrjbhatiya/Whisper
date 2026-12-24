import { useCallback, useEffect, useState } from "react";
import { FiMonitor, FiSmartphone, FiRefreshCw } from "react-icons/fi";
import { apiFetch } from "../lib/api";
import { useConfirm } from "../lib/confirmation";

export default function DevicesPage({ token, onLogout }) {
  const [devices, setDevices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const confirm = useConfirm();
  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try { const result = await apiFetch("/api/users/devices", { token }); setDevices(result.devices || []); }
    catch (failure) { setError(failure.message || "Couldn't load devices."); }
    finally { setLoading(false); }
  }, [token]);
  useEffect(() => { load(); }, [load]);
  const remove = async (device) => {
    if (busy || !(await confirm({ title: "Log out device?", description: device.current ? "This will log you out on this device." : `Log out ${device.device}?`, confirmLabel: "Log out" }))) return;
    if (device.current) { onLogout(); return; }
    setBusy(device.id);
    setError("");
    try { await apiFetch(`/api/users/devices/${encodeURIComponent(device.id)}`, { method: "DELETE", token }); setDevices((items) => items.filter((item) => item.id !== device.id)); }
    catch (failure) { setError(failure.message || "Couldn't log out that device."); }
    finally { setBusy(""); }
  };
  return <div className="space-y-3">
    <div className="flex items-center justify-between gap-3"><p className="text-sm text-ink-500 dark:text-neutral-400">Devices signed in to Whisper</p><button type="button" onClick={load} disabled={loading} aria-label="Refresh devices" className="grid h-10 w-10 place-items-center rounded-xl hover:bg-fog-100 disabled:opacity-50 dark:hover:bg-white/10"><FiRefreshCw size={18} /></button></div>
    {error && <p role="alert" className="text-sm text-red-500">{error}</p>}
    {loading && !devices.length ? <p className="text-sm text-ink-500 dark:text-neutral-400">Loading devices…</p> : !devices.length ? <p className="text-sm text-ink-500 dark:text-neutral-400">No devices found.</p> : <div className="divide-y divide-fog-200 overflow-hidden rounded-2xl border border-fog-200 bg-white dark:divide-white/10 dark:border-white/10 dark:bg-coal-raised">{devices.map((device) => {
      const Icon = /Android|iPhone|iPad/i.test(device.device) ? FiSmartphone : FiMonitor;
      const lastActive = new Date(device.lastActiveAt);
      return <div key={device.id} className="flex items-center gap-3 p-4"><span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-iris-500/10 text-iris-600 dark:text-iris-300"><Icon size={20} /></span><span className="min-w-0 flex-1"><span className="block break-words text-sm font-semibold">{device.device}{device.current ? " · This device" : ""}</span><span className="mt-1 block text-xs text-ink-500 dark:text-neutral-400">{Number.isNaN(lastActive.getTime()) ? "Last active unknown" : `Last active ${lastActive.toLocaleString()}`}</span></span><button type="button" disabled={Boolean(busy)} onClick={() => remove(device)} className="shrink-0 rounded-lg px-2 py-2 text-sm font-semibold text-iris-600 disabled:opacity-50 dark:text-iris-300">{busy === device.id ? "Logging out…" : "Log out"}</button></div>;
    })}</div>}
  </div>;
}
