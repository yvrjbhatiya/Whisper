import { Capacitor } from "@capacitor/core";
import { Haptics, ImpactStyle } from "@capacitor/haptics";
import { motionAllowed } from "./motion";

export function tapHaptic() {
  if (!motionAllowed()) return;
  if (Capacitor.isNativePlatform()) Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
  else {
    try { navigator.vibrate?.(8); } catch { return; }
  }
}
