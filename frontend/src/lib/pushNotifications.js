import { Capacitor } from "@capacitor/core";
import { PushNotifications } from "@capacitor/push-notifications";
import { apiFetch } from "./api";

const isAndroid = () => Capacitor.getPlatform() === "android";
const tokenKey = "whisperPushToken";

export async function requestPushPermission() {
  if (!isAndroid()) return "unavailable";
  let permission = await PushNotifications.checkPermissions();
  if (permission.receive !== "granted") permission = await PushNotifications.requestPermissions();
  if (permission.receive === "granted") await PushNotifications.register();
  return permission.receive;
}

export async function startPushNotifications(authToken, onOpenRoom) {
  if (!isAndroid()) return () => {};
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
    let permission = await PushNotifications.checkPermissions();
    if (permission.receive === "prompt") permission = await PushNotifications.requestPermissions();
    if (!stopped && permission.receive === "granted") await PushNotifications.register();
  } catch (error) { console.error("Could not start notifications:", error); }
  return () => { stopped = true; listeners.forEach((listener) => listener.remove()); };
}

export async function removePushNotifications(authToken) {
  if (!isAndroid()) return;
  const pushToken = localStorage.getItem(tokenKey);
  if (pushToken && authToken) await apiFetch("/api/users/push-token", { method: "DELETE", token: authToken, body: { token: pushToken } });
  await PushNotifications.unregister();
  localStorage.removeItem(tokenKey);
}
