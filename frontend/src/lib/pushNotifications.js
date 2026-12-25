import { Capacitor, registerPlugin } from "@capacitor/core";
import { PushNotifications } from "@capacitor/push-notifications";
import { apiFetch } from "./api";

const isAndroid = () => Capacitor.getPlatform() === "android";
const tokenKey = "whisperPushToken";
const notificationPromptKey = "whisperNotificationPermissionAsked";
const ChatNotifications = registerPlugin("ChatNotifications");
let permissionRequest;
let askedThisLaunch = false;

export async function requestPushPermission() {
  if (!isAndroid()) return "unavailable";
  if (permissionRequest) return permissionRequest;
  permissionRequest = (async () => {
    let permission = await PushNotifications.checkPermissions();
    let asked = askedThisLaunch;
    try { asked ||= localStorage.getItem(notificationPromptKey) === "1"; } catch { /* Remember for this launch. */ }
    if (permission.receive !== "granted" && !asked) {
      askedThisLaunch = true;
      try { localStorage.setItem(notificationPromptKey, "1"); } catch { /* Remember for this launch. */ }
      try { permission = await PushNotifications.requestPermissions(); }
      catch (error) {
        askedThisLaunch = false;
        try { localStorage.removeItem(notificationPromptKey); } catch { /* Storage is optional. */ }
        throw error;
      }
    }
    return permission.receive;
  })();
  try { return await permissionRequest; } finally { permissionRequest = null; }
}

export async function startPushNotifications(authToken, onOpenRoom) {
  if (!isAndroid()) return () => {};
  try { await ChatNotifications.setSession({ token: authToken || "" }); } catch (error) { console.error("Could not prepare notification actions:", error); }
  let stopped = false;
  const listeners = [];
  listeners.push(await PushNotifications.addListener("registration", async ({ value }) => {
    if (stopped) return;
    try {
      await apiFetch("/api/users/push-token", { method: "POST", token: authToken, body: { token: value, platform: "android" } });
      localStorage.setItem(tokenKey, value);
    } catch (error) { console.error("Could not register notifications:", error); }
  }));
  listeners.push(await PushNotifications.addListener("registrationError", (error) => console.error("Push registration failed:", error)));
  listeners.push(await PushNotifications.addListener("pushNotificationActionPerformed", ({ notification }) => {
    const room = notification?.data?.room;
    if (room) onOpenRoom(room);
  }));
  try {
    await PushNotifications.createChannel({ id: "messages", name: "Messages", importance: 4, visibility: 0 });
    const permission = await requestPushPermission();
    if (!stopped && permission === "granted") await PushNotifications.register();
  } catch (error) { console.error("Could not start notifications:", error); }
  return () => { stopped = true; listeners.forEach((listener) => listener.remove()); };
}

export async function removePushNotifications(authToken) {
  if (!isAndroid()) return;
  const pushToken = localStorage.getItem(tokenKey);
  if (pushToken && authToken) await apiFetch("/api/users/push-token", { method: "DELETE", token: authToken, body: { token: pushToken } });
  await PushNotifications.unregister();
  try { await ChatNotifications.setSession({ token: "" }); } catch { /* Session cleanup is best effort. */ }
  localStorage.removeItem(tokenKey);
}
