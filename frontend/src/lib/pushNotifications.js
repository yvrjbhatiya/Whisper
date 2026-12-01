import { Capacitor, registerPlugin } from "@capacitor/core";

const WhisperPush = registerPlugin("WhisperPush");

// Native FCM registration. Returns null in the web app so browser use stays
// unaffected; Android users see the system notification permission prompt.
export async function registerAndroidPush() {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== "android") return null;
  const { token } = await WhisperPush.register();
  return token || null;
}
