import { Capacitor } from "@capacitor/core";

export const nativeStage = import.meta.env.MODE === "mls-stage" &&
  Capacitor.getPlatform() === "android" && location.origin === "https://localhost";
export const nativeMls = Capacitor.getPlatform() === "android" && location.origin === "https://localhost";
export function mlsOriginAllowed() {
  return (import.meta.env.MODE === "mls-stage" ? location.hostname === "127.0.0.1" || nativeStage : location.protocol === "https:") &&
    isSecureContext && Boolean(navigator.locks);
}
