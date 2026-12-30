package com.whisper.chat;

import android.content.Intent;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.List;

@CapacitorPlugin(name = "ChatNotifications")
public class ChatNotificationPlugin extends Plugin {
    private static volatile boolean resumed;
    private static volatile String visibleOwner = "";
    private Intent pendingTap;

    static void activityResumed(boolean active) { resumed = active; }
    static void foregroundAccount(String owner) { visibleOwner = owner; }
    static boolean foregroundFor(String owner) { return resumed && visibleOwner.equals(owner); }

    @Override
    public void load() {
        pendingTap = getActivity().getIntent();
        try {
            NotificationSession binding = NotificationSession.load(getContext());
            if (binding != null) NotificationActionQueue.recover(getContext(), binding);
        } catch (Exception ignored) {}
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        JSObject tap = parseTap(getContext(), intent);
        if (tap != null) notifyListeners("openConversation", tap, true);
    }

    static JSObject parseTap(android.content.Context context, Intent intent) {
        if (intent == null || !ChatAlerts.OPEN.equals(intent.getAction()) || intent.getData() == null ||
                !"whisper".equals(intent.getData().getScheme()) || !"notification".equals(intent.getData().getAuthority())) return null;
        List<String> parts = intent.getData().getPathSegments();
        if (parts.size() != 4 || !ChatAlerts.OPEN.equals(parts.get(0)) || parts.get(2).isEmpty()) return null;
        try {
            NotificationSession binding = NotificationSession.load(context);
            if (binding == null || !binding.lease.equals(parts.get(1)) ||
                NotificationActionReceiver.protectedDestination(parts.get(2)) ||
                AppLock.protectedChat(context, binding.owner, parts.get(2))) return null;
            return new JSObject().put("room", parts.get(2)).put("owner", binding.owner);
        } catch (Exception ignored) { return null; }
    }

    @PluginMethod
    public void getPendingRoom(PluginCall call) {
        JSObject tap = parseTap(getContext(), pendingTap);
        pendingTap = null;
        call.resolve(tap == null ? new JSObject() : tap);
    }

    @PluginMethod
    public void setForegroundAccount(PluginCall call) {
        foregroundAccount(call.getString("owner", ""));
        call.resolve();
    }

    @PluginMethod
    public void setPolicy(PluginCall call) {
        try {
            ChatAlerts.setPolicy(getContext(), call.getString("owner", ""), call.getObject("policy", new JSObject()));
            call.resolve();
        } catch (Exception error) { call.reject("Could not store notification settings.", error); }
    }

    @PluginMethod
    public void clearRoom(PluginCall call) {
        try {
            NotificationSession binding = NotificationSession.load(getContext());
            Long timestamp = call.getLong("timestamp");
            if (binding != null && binding.owner.equals(call.getString("owner")) && timestamp != null)
                ChatAlerts.readThrough(getContext(), binding.lease, call.getString("room"), call.getString("id"), timestamp);
            call.resolve();
        } catch (Exception error) { call.reject("Could not clear conversation notifications.", error); }
    }

    @PluginMethod
    public void setSession(PluginCall call) {
        try {
            String token = call.getString("token", "");
            NotificationSession old = null;
            try { old = NotificationSession.load(getContext()); } catch (Exception ignored) {}
            NotificationSession.set(getContext(), call.getString("owner", ""), call.getString("session", ""),
                call.getString("device", ""), token, call.getString("origin", ""));
            NotificationSession current = NotificationSession.load(getContext());
            if (current == null || old == null || !current.lease.equals(old.lease)) {
                NotificationActionQueue.park(getContext(), old);
                ChatAlerts.clear(getContext());
            }
            if (Boolean.TRUE.equals(call.getBoolean("accountDeleted", false)))
                NotificationActionQueue.discardAccount(getContext(), call.getString("owner", ""));
            if (current == null) {
                visibleOwner = "";
                pendingTap = null;
            } else NotificationActionQueue.recover(getContext(), current);
            call.resolve();
        } catch (Exception error) { call.reject("Could not securely store notification session.", error); }
    }

    @PluginMethod
    public void discardReplies(PluginCall call) {
        String owner = call.getString("owner", "");
        try {
            if (!owner.isEmpty()) NotificationActionQueue.discardAccount(getContext(), owner);
            call.resolve();
        } catch (Exception error) { call.reject("Could not clear notification replies.", error); }
    }

    @PluginMethod
    public void hasSession(PluginCall call) {
        try {
            NotificationSession binding = NotificationSession.load(getContext());
            boolean matches = binding != null && binding.owner.equals(call.getString("owner", "")) &&
                binding.device.equals(call.getString("device", "")) && binding.session.equals(call.getString("session", "")) &&
                binding.origin.equals(call.getString("origin", "").replaceFirst("/$", ""));
            call.resolve(new JSObject().put("matches", matches));
        } catch (Exception error) { call.resolve(new JSObject().put("matches", false)); }
    }
}
