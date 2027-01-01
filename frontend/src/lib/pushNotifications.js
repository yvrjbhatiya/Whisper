import { Capacitor, registerPlugin } from "@capacitor/core";
import { PushNotifications } from "@capacitor/push-notifications";
import { apiFetch } from "./api";
import { API_URL } from "./config";

const isAndroid = () => import.meta.env.MODE !== "mls-stage" && Capacitor.getPlatform() === "android";
const notificationPromptKey = "whisperNotificationPermissionAsked";
const ChatNotifications = registerPlugin("ChatNotifications");
let permissionRequest;
let askedThisLaunch = false;
let registrationGeneration = 0;
let unregistering = Promise.resolve();

export async function requestPushPermission() {
  if (!isAndroid()) return "unavailable";
  if (permissionRequest) return permissionRequest;
  permissionRequest = (async () => {
    let permission = await PushNotifications.checkPermissions();
    let asked = askedThisLaunch;
    try { asked ||= localStorage.getItem(notificationPromptKey) === "1"; } catch { /* empty */ }
    if (permission.receive !== "granted" && !asked) {
      askedThisLaunch = true;
      try { localStorage.setItem(notificationPromptKey, "1"); } catch { /* empty */ }
      try { permission = await PushNotifications.requestPermissions(); }
      catch (error) {
        askedThisLaunch = false;
        try { localStorage.removeItem(notificationPromptKey); } catch { /* empty */ }
        throw error;
      }
    }
    return permission.receive;
  })();
  try { return await permissionRequest; } finally { permissionRequest = null; }
}

export function startPushNotifications(authToken, onOpenRoom, owner, onIncomingPush) {
  if (!isAndroid()) return () => {};
  const controller = new AbortController();
  const { signal } = controller;
  const generation = ++registrationGeneration;
  const active = () => !signal.aborted && generation === registrationGeneration;
  const listeners = [];
  const origin = API_URL.replace(/\/$/, "");
  const account = String(owner || "");
  let latest;
  let registered;
  let registering = Promise.resolve();
  const add = async (plugin, event, callback) => {
    if (!active()) return;
    const handle = await plugin.addListener(event, callback);
    if (active()) listeners.push(handle);
    else await handle.remove();
  };
  const open = (tap) => {
    if (active() && tap?.room && tap.owner === account) onOpenRoom(tap.room);
  };
  const register = async () => {
    await unregistering;
    if (active() && await requestPushPermission() === "granted" && active()) await PushNotifications.register();
  };
  const onOnline = () => { void register().catch(() => {}); };
  const onRegistration = ({ value }) => {
    if (!active() || !value) return;
    latest = value;
    registering = registering.then(async () => {
      if (!active() || latest !== value || registered === value) return;
      const registration = await apiFetch("/api/users/push-token", {
        method: "POST", token: authToken, signal, body: { token: value, platform: "android" },
      });
      if (!active() || latest !== value) return;
      const binding = { owner: account, device: value, session: registration.sessionId || "", origin };
      const { matches } = await ChatNotifications.hasSession(binding);
      if (!matches) {
        if (!active() || latest !== value) return;
        const result = await apiFetch("/api/users/notification-credential", {
          method: "POST", token: authToken, signal, body: { token: value },
        });
        if (!active() || latest !== value) return;
        await ChatNotifications.setSession({ ...binding, token: result.credential, session: result.sessionId });
      }
      if (active()) {
        registered = value;
        try { localStorage.removeItem("whisperPushToken"); } catch { /* empty */ }
      }
    }).catch(() => { if (active()) console.warn("Could not register Android notifications."); });
  };
  const onPush = ({ data }) => {
    if (!active() || !data?.room || data.recipientId !== account) return;
    if (data.protocol === "mls-v1") {
      window.dispatchEvent(new CustomEvent("whisper:mls-push", { detail: { owner:account, source:data.room } }));
      return;
    }
    const timestamp = Number(data.timestamp);
    onIncomingPush?.({
      id: data.messageId,
      messageId: data.messageId,
      room: data.room,
      kind: data.kind,
      title: data.title,
      text: data.body || "New message",
      senderName: data.senderName,
      userId: data.senderId,
      timestamp: new Date(Number.isFinite(timestamp) ? timestamp : Date.now()).toISOString(),
    });
  };
  window.addEventListener("online", onOnline);
  (async () => {
    await add(ChatNotifications, "openConversation", open);
    if (active()) open(await ChatNotifications.getPendingRoom());
    await add(PushNotifications, "registration", onRegistration);
    await add(PushNotifications, "registrationError", () => { if (active()) console.warn("Android push registration failed."); });
    await add(PushNotifications, "pushNotificationReceived", onPush);
    await register();
  })().catch(() => { if (active()) console.warn("Could not start Android notifications."); });
  return () => {
    controller.abort();
    window.removeEventListener("online", onOnline);
    for (const listener of listeners) void listener.remove();
  };
}

export function setForegroundNotificationAccount(owner) {
  if (isAndroid()) void ChatNotifications.setForegroundAccount({ owner: String(owner || "") }).catch(() => {});
}

export function setChatNotificationPolicy(owner, policy) {
  if (isAndroid() && owner) void ChatNotifications.setPolicy({ owner: String(owner), policy }).catch(() => {});
}

export async function clearChatNotification(room, owner, through) {
  if (isAndroid() && room && through?.id && Number.isFinite(through.timestamp)) {
    try { await ChatNotifications.clearRoom({ room, owner: String(owner), ...through }); } catch { /* empty */ }
  }
}

export async function discardNotificationReplies(owner) {
  if (isAndroid()) await ChatNotifications.discardReplies({ owner: String(owner) });
}

export async function removePushNotifications({ owner, accountDeleted = false }) {
  if (!isAndroid()) return;
  registrationGeneration++;
  try { localStorage.removeItem("whisperPushToken"); } catch { /* empty */ }
  const local = Promise.allSettled([ChatNotifications.setSession({ token: "", owner: String(owner), accountDeleted }), PushNotifications.unregister()]);
  unregistering = local;
  const native = await local;
  const failure = native.find((result) => result.status === "rejected");
  if (failure) throw failure.reason;
}
