package com.whisper.chat;

import android.content.Context;
import android.content.SharedPreferences;
import java.net.URI;
import java.util.UUID;
import org.json.JSONObject;

final class NotificationSession {
    private static final String PREFS = "whisper_notification_actions";
    private static final String ALIAS = "whisper_notification_binding";

    final String owner, session, device, credential, origin, lease;

    private NotificationSession(JSONObject value) throws Exception {
        owner = value.getString("owner");
        session = value.getString("session");
        device = value.getString("device");
        credential = value.getString("credential");
        origin = value.getString("origin");
        lease = value.getString("lease");
    }

    static synchronized NotificationSession load(Context context) throws Exception {
        String value = prefs(context).getString("binding", "");
        return value.isEmpty() ? null : new NotificationSession(new JSONObject(SessionTokenStore.unseal(ALIAS, value)));
    }

    static synchronized boolean isCurrent(Context context, String lease) throws Exception {
        NotificationSession binding = load(context);
        return binding != null && binding.lease.equals(lease);
    }

    static synchronized void set(Context context, String owner, String session, String device, String credential, String origin) throws Exception {
        SharedPreferences storage = prefs(context);
        if (credential.isEmpty()) {
            if (!storage.edit().clear().commit()) throw new IllegalStateException("Notification storage unavailable.");
            return;
        }
        URI address = new URI(origin);
        if (!"https".equalsIgnoreCase(address.getScheme()) || address.getHost() == null ||
                address.getRawUserInfo() != null || address.getRawQuery() != null || address.getRawFragment() != null ||
                (address.getRawPath() != null && !address.getRawPath().isEmpty() && !"/".equals(address.getRawPath())) ||
                owner.isEmpty() || session.isEmpty() || device.isEmpty() || !credential.matches("wn_[a-f0-9]{64}"))
            throw new IllegalArgumentException("Invalid notification session.");
        String endpoint = origin.replaceFirst("/$", "");
        NotificationSession old = null;
        try { old = load(context); } catch (Exception ignored) {}
        String lease = old != null && old.owner.equals(owner) && old.session.equals(session) && old.origin.equals(endpoint)
            ? old.lease : UUID.randomUUID().toString();
        JSONObject value = new JSONObject().put("owner", owner).put("session", session).put("device", device)
            .put("credential", credential).put("origin", endpoint).put("lease", lease);
        if (!storage.edit().putString("binding", SessionTokenStore.seal(ALIAS, value.toString()))
                .remove("session_token").remove("session_iv").remove("device").remove("owner").remove("session").commit())
            throw new IllegalStateException("Notification storage unavailable.");
    }

    static synchronized void updateDevice(Context context, NotificationSession previous, String device) throws Exception {
        NotificationSession current = load(context);
        if (current != null && current.lease.equals(previous.lease) && current.device.equals(previous.device)
                && current.credential.equals(previous.credential)) {
            set(context, current.owner, current.session, device, current.credential, current.origin);
        }
    }

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private NotificationSession() { throw new AssertionError(); }
}
