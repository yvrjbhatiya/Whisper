import { Capacitor } from "@capacitor/core";

export const nativeStage = import.meta.env.MODE === "mls-stage" &&
  Capacitor.getPlatform() === "android" && location.origin === "https://localhost";
export function mlsOriginAllowed() {
  return (location.hostname === "127.0.0.1" || nativeStage) &&
    isSecureContext && Boolean(navigator.locks);
}
