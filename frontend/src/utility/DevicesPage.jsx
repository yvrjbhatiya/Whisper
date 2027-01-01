import { useActions } from "../lib/useActions";
import { Capacitor } from "@capacitor/core";
import DevicePrivacySettings from "./AppLockSettings";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  FiMonitor,
  FiSmartphone,
  FiRefreshCw,
  FiChevronRight,
  FiLogOut,
  FiShield,
} from "react-icons/fi";
import { apiFetch } from "../lib/api";
import { useConfirm } from "../lib/confirmation";
import Modal, { fieldClass, primaryBtn } from "./Modal";
const card =
  "overflow-hidden rounded-[14px] border border-fog-200 bg-white divide-y divide-fog-200 dark:border-white/10 dark:bg-coal-raised dark:divide-white/10";
const heading = "px-1 text-xs font-medium text-iris-600 dark:text-iris-300";
const muted = "text-xs text-ink-500 dark:text-neutral-400";
const row =
  "flex min-h-[60px] w-full items-center gap-3 px-3 py-3 text-left hover:bg-fog-50 dark:hover:bg-white/5 disabled:opacity-50";
function lastActive(device) {
  const date = new Date(device.lastActiveAt);
  return !device.lastActiveAt || Number.isNaN(date.getTime())
    ? "Last active unknown"
    : `Last active ${date.toLocaleString()}`;
}
function DeviceIcon({ device, size = 22 }) {
  const Icon = /Android|iPhone|iPad/i.test(device.device)
    ? FiSmartphone
    : FiMonitor;
  return (
    <Icon size={size} className="shrink-0 text-ink-500 dark:text-neutral-400" />
  );
}
export default function DevicesPage({ encryptionDevices, ...props }) {
  if (encryptionDevices) return <div className={card}>{encryptionDevices}</div>;
  return <LoginDevices {...props} />;
}

function LoginDevices({ token, onLogout }) {
  const { run, pending } = useActions();
  const generation = useRef(0);
  const [devices, setDevices] = useState([]),
    [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(""),
    [error, setError] = useState(""),
    [otherPassword, setOtherPassword] = useState(null),
    [selected, setSelected] = useState(null);
  const confirm = useConfirm();
  const load = useCallback(async () => {
    const revision = ++generation.current;
    setLoading(true);
    setError("");
    try {
      const result = await apiFetch("/api/users/devices", { token });
      if (revision === generation.current) setDevices(result.devices || []);
    } catch (e) {
      if (revision === generation.current) setError(e.message || "Couldn't load devices.");
    } finally {
      setLoading(false);
    }
  }, [token]);
  useEffect(() => {
    load();
  }, [load]);
  const remove = async (device) => {
    if (busy || pending.has(device.id)) return;
    setSelected(null);
    if (
      !(await confirm({
        title: "Log out device?",
        description: device.current
          ? "This will log you out on this device."
          : `Log out ${device.device}?`,
        confirmLabel: "Log out",
      }))
    )
      return;
    if (device.current) {
      onLogout();
      return;
    }
    return run(device.id, async () => {
      setError("");
      try {
        await apiFetch(`/api/users/devices/${encodeURIComponent(device.id)}`, {
          method: "DELETE",
          token,
        });
        generation.current++;
        setDevices((items) => items.filter((item) => item.id !== device.id));
      } catch (e) {
        setError(e.message || "Couldn't log out that device.");
      }
    });
  };
  const revokeOthers = async (event) => {
    event.preventDefault();
    if (busy) return;
    setBusy("others");
    setError("");
    try {
      const { confirmPassword } = await import("../lib/accountPassword");
      const user = await confirmPassword(otherPassword);
      await apiFetch("/api/users/devices/others", {
        method: "DELETE",
        token: await user.getIdToken(true),
      });
      setOtherPassword(null);
      generation.current++;
      setDevices(items => items.filter(device => device.current));
    } catch (e) {
      setError(
        ["auth/invalid-credential", "auth/wrong-password"].includes(e.code)
          ? "Current password is incorrect."
          : e.message || "Couldn't log out devices.",
      );
      setOtherPassword("");
    } finally {
      setBusy("");
    }
  };
  const others = devices.filter((d) => !d.current),
    current = devices.filter((d) => d.current);
  const deviceRow = (device) => (
    <button
      key={device.id}
      type="button"
      className={row}
      disabled={Boolean(busy) || pending.has(device.id)} aria-busy={pending.has(device.id)}
      onClick={() => setSelected(device)}
    >
      <DeviceIcon device={device} />
      <span className="min-w-0 flex-1">
        <span className="block break-words text-sm font-medium">
          {device.device}
        </span>
        <span className={`mt-1 block ${muted}`}>{lastActive(device)}</span>
        {device.current && (
          <span className="mt-1 block text-xs text-iris-600 dark:text-iris-300">
            This device
          </span>
        )}
      </span>
      {pending.has(device.id) ? <FiRefreshCw size={15} className="animate-spin" /> : <FiChevronRight size={15} />}
    </button>
  );
  return (
    <div className="min-w-0 space-y-5">
      <div className="flex items-center justify-between gap-3">
        <p className={muted}>Devices signed in to Whisper. This list tracks sign-ins. Encryption verification is unavailable.</p>
        <button
          type="button"
          onClick={load}
          disabled={loading || Boolean(busy)}
          aria-label="Refresh devices"
          className="grid h-10 w-10 place-items-center rounded-xl hover:bg-fog-100 disabled:opacity-50 dark:hover:bg-white/10"
        >
          <FiRefreshCw size={18} className={loading ? "animate-spin" : ""} />
        </button>
      </div>
      {error && otherPassword === null && (
        <p role="alert" className="text-xs text-red-500">
          {error}
        </p>
      )}
      {loading && !devices.length ? (
        <p className={muted}>Loading devices…</p>
      ) : !devices.length && !error ? (
        <p className={muted}>No devices found.</p>
      ) : null}
      {!!current.length && (
        <section className="space-y-2">
          <h3 className={heading}>Current device</h3>
          <div className={card}>{current.map(deviceRow)}</div>
        </section>
      )}
      {!!devices.length && (
        <section className="space-y-2">
          <div className="flex justify-between">
            <h3 className={heading}>Other devices</h3>
            <span className={muted}>{others.length} sessions</span>
          </div>
          <div className={card}>
            {others.length ? (
              others.map(deviceRow)
            ) : (
              <p className={`p-3 ${muted}`}>No other devices.</p>
            )}
          </div>
        </section>
      )}
      {!!others.length && (
        <div className={card}>
          <button
            type="button"
            className={`${row} text-red-500`}
            disabled={Boolean(busy) || pending.size > 0}
            onClick={() => {
              setError("");
              setOtherPassword("");
            }}
          >
            <FiLogOut size={18} />
            <span className="text-sm font-medium">
              Log out all other devices
            </span>
          </button>
        </div>
      )}
      <div className={`flex items-start gap-2 ${muted}`}>
        <FiShield size={16} className="shrink-0" />
        <p>Log out any device you don't recognize.</p>
      </div>
      {Capacitor.getPlatform() === "android" && (
        <section className="space-y-2.5">
          <h3 className={heading}>Screen and gallery</h3>
          <div className={`${card} px-3 py-2`}>
            <DevicePrivacySettings />
          </div>
        </section>
      )}
      {selected && (
        <Modal title="Device details" onClose={() => setSelected(null)}>
          <div className="space-y-4">
            <div className="flex flex-col items-center gap-2 py-2">
              <DeviceIcon device={selected} size={32} />
              <p className="text-sm font-semibold">{selected.device}</p>
              {selected.current && <p className={muted}>This device</p>}
            </div>
            <p className={muted}>{lastActive(selected)}</p>
            <button
              type="button"
              className="min-h-11 w-full rounded-xl bg-red-500/10 text-sm font-semibold text-red-500"
              onClick={() => remove(selected)}
            >
              Log out this device
            </button>
          </div>
        </Modal>
      )}
      {otherPassword !== null && (
        <Modal
          title="Log out other devices"
          subtitle="Confirm your current password to keep only this session."
          onClose={() => {
            if (!busy) {
              setError("");
              setOtherPassword(null);
            }
          }}
        >
          <form className="space-y-3" onSubmit={revokeOthers}>
            <input
              type="password"
              aria-label="Current password"
              placeholder="Current password"
              autoComplete="current-password"
              className={fieldClass}
              required
              disabled={Boolean(busy)}
              value={otherPassword}
              onChange={(e) => setOtherPassword(e.target.value)}
            />
            {error && (
              <p role="alert" className="text-xs text-red-500">
                {error}
              </p>
            )}
            <button
              className={primaryBtn}
              disabled={Boolean(busy)}
              type="submit"
            >
              {busy ? "Logging out…" : "Log out other devices"}
            </button>
          </form>
        </Modal>
      )}
    </div>
  );
}
