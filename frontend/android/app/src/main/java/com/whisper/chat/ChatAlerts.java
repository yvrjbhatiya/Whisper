package com.whisper.chat;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.service.notification.StatusBarNotification;
import androidx.core.app.NotificationCompat;
import androidx.core.app.Person;
import androidx.core.app.RemoteInput;
import androidx.core.graphics.drawable.IconCompat;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONObject;

final class ChatAlerts {
    static final String PREFIX = "com.whisper.chat.NOTIFICATION_";
    static final String REPLY = PREFIX + "REPLY";
    static final String MUTE = PREFIX + "MUTE";
    static final String READ = PREFIX + "READ";
    static final String DISMISS = PREFIX + "DISMISS";
    static final String OPEN = PREFIX + "OPEN";
    static final String INPUT = "reply_text";
    private static final long RETENTION = 2L * 24 * 60 * 60 * 1000;
    private static final String PREFS = "whisper_notifications";

    static synchronized boolean accepts(Context context, NotificationSession binding, Map<String, String> data) throws Exception {
        String room = data.get("room"), id = data.get("messageId");
        if (!canNotify(context) || room == null || id == null || !id.matches("[a-f0-9]{24}") ||
            !allows(policy(context, binding.owner), "room".equals(data.get("kind")), room)) return false;
        JSONObject state = read(context, room);
        JSONObject through = state.optJSONObject("through");
        long sent;
        try { sent = Long.parseLong(data.get("timestamp")); } catch (NumberFormatException ignored) { return false; }
        return sent >= System.currentTimeMillis() - RETENTION && (through == null || compare(sent, id, through) > 0)
            && history(state).stream().noneMatch(item -> id.equals(item.optString("id")));
    }

    static synchronized void receive(Context context, NotificationSession binding, Map<String, String> data) throws Exception {
        if (!NotificationSession.isCurrent(context, binding.lease) || !canNotify(context)) return;
        String room = data.get("room");
        String id = data.get("messageId");
        if (room == null || room.length() > 128 || id == null || !id.matches("[0-9a-f]{24}")) return;
        boolean encrypted = "mls-v1".equals(data.get("protocol"));
        if (NotificationActionReceiver.protectedDestination(room) || (!encrypted && !"legacy".equals(data.getOrDefault("protocol", "legacy")))) return;
        if (AppLock.protectedChat(context, binding.owner, room)) return;
        JSONObject policy = policy(context, binding.owner);
        boolean group = "room".equals(data.get("kind"));
        if (!allows(policy, group, room)) return;
        long sent;
        try { sent = Long.parseLong(data.get("timestamp")); } catch (NumberFormatException ignored) { return; }
        if (sent < System.currentTimeMillis() - RETENTION) return;
        JSONObject state = read(context, room);
        JSONObject boundary = state.optJSONObject("through");
        if (boundary != null && compare(sent, id, boundary) <= 0) return;
        List<JSONObject> history = history(state);
        if (history.stream().anyMatch(item -> id.equals(item.optString("id")))) return;
        boolean older = !history.isEmpty() && compare(sent, id, history.get(history.size() - 1)) < 0;
        state.put("encrypted", encrypted || state.optBoolean("encrypted"));
        boolean unlocked = !AppLock.enabled(context) && !state.optBoolean("encrypted");
        boolean preview = unlocked && "1".equals(data.get("preview")) && policy.optBoolean("previews", true);
        boolean sender = unlocked && "1".equals(data.getOrDefault("sender", data.get("preview"))) && policy.optBoolean("sender", true);
        redact(history, sender, preview);
        JSONObject row = new JSONObject().put("id", id).put("timestamp", sent)
            .put("sender", sender ? text(data.get("senderName"), "Whisper") : "Whisper")
            .put("senderId", sender ? text(data.get("senderId"), "") : "")
            .put("avatar", sender ? text(data.get("senderAvatar"), "") : "")
            .put("body", preview ? text(data.get("body"), "New message") : "New message");
        history.add(row);
        history.sort((a, b) -> compare(a.optLong("timestamp"), a.optString("id"), b));
        if (history.size() > 8) {
            JSONObject removed = history.remove(0);
            state.put("through", new JSONObject().put("id", removed.optString("id")).put("timestamp", removed.optLong("timestamp")));
        }
        state.put("history", new JSONArray(history)).put("group", group)
            .put("title", sender ? text(data.get("title"), "Whisper") : "Whisper")
            .put("roomIcon", sender ? text(data.get("roomIcon"), "") : "");
        save(context, room, state, false);
        render(context, binding, room, state, history, older);
    }

    static synchronized void dismiss(Context context, String lease, String room, String id) throws Exception {
        if (!NotificationSession.isCurrent(context, lease)) return;
        List<JSONObject> history = history(read(context, room));
        if (history.isEmpty()) return;
        JSONObject tip = history.get(history.size() - 1);
        if (id.equals(tip.optString("id"))) readThrough(context, lease, room, id, tip.optLong("timestamp"));
    }

    static synchronized void readThrough(Context context, String lease, String room, String id, long timestamp) throws Exception {
        NotificationSession binding = NotificationSession.load(context);
        if (binding == null || !binding.lease.equals(lease) || room == null || id == null) return;
        JSONObject state = read(context, room);
        JSONObject previous = state.optJSONObject("through");
        if (previous != null && compare(timestamp, id, previous) <= 0) return;
        List<JSONObject> history = history(state);
        history.removeIf(item -> compare(timestamp, id, item) >= 0);
        state.put("through", new JSONObject().put("id", id).put("timestamp", timestamp))
            .put("history", new JSONArray(history));
        save(context, room, state, true);
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (history.isEmpty()) {
            manager.cancel(room, 0);
            ConversationShortcut.remove(context, room);
        }
        else render(context, binding, room, state, history, true);
    }

    static synchronized void status(Context context, String lease, String room, String messageId, String status) {
        if (room == null) return;
        try {
            if (!NotificationSession.isCurrent(context, lease)) return;
            List<JSONObject> history = history(read(context, room));
            if (history.isEmpty() || !messageId.equals(history.get(history.size() - 1).optString("id"))) return;
            NotificationManager manager = context.getSystemService(NotificationManager.class);
            for (StatusBarNotification item : manager.getActiveNotifications()) {
                if (room.equals(item.getTag()) && item.getId() == 0) {
                    Notification notification = Notification.Builder.recoverBuilder(context, item.getNotification())
                        .setSubText(status).setOnlyAlertOnce(true).build();
                    manager.notify(room, 0, notification);
                    return;
                }
            }
        } catch (Exception ignored) {}
    }

    static synchronized void muted(Context context, NotificationSession binding, String room) throws Exception {
        if (!NotificationSession.isCurrent(context, binding.lease)) return;
        JSONObject current = policy(context, binding.owner);
        JSONArray rooms = current.optJSONArray("muted");
        if (rooms == null) rooms = new JSONArray();
        if (!muted(current, room)) rooms.put(room);
        setPolicy(context, binding.owner, current.put("muted", rooms));
        forget(context, room);
    }

    static synchronized void forget(Context context, String room) {
        context.getSystemService(NotificationManager.class).cancel(room, 0);
        ConversationShortcut.remove(context, room);
        prefs(context).edit().remove("room:" + room).apply();
    }

    static synchronized void clear(Context context) {
        context.getSystemService(NotificationManager.class).cancelAll();
        ConversationShortcut.remove(context, null);
        prefs(context).edit().clear().apply();
    }

    static synchronized void setPolicy(Context context, String owner, JSONObject next) throws Exception {
        if (owner.isEmpty()) return;
        JSONObject previous = policy(context, owner);
        context.getSharedPreferences("whisper_notification_actions", Context.MODE_PRIVATE).edit()
            .putString("policy", new JSONObject().put("owner", owner).put("value", next).toString()).apply();
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        for (StatusBarNotification item : manager.getActiveNotifications()) {
            String room = item.getTag();
            if (room == null || item.getId() != 0) continue;
            JSONObject state = read(context, room);
            boolean group = state.optBoolean("group");
            boolean stricter = previous.optBoolean("previews", true) && !next.optBoolean("previews", true)
                || previous.optBoolean("sender", true) && !next.optBoolean("sender", true);
            if (!allows(next, group, room) || stricter) forget(context, room);
        }
    }

    private static JSONObject policy(Context context, String owner) throws Exception {
        JSONObject stored = new JSONObject(context.getSharedPreferences("whisper_notification_actions", Context.MODE_PRIVATE)
            .getString("policy", "{}"));
        JSONObject value = stored.optJSONObject("value");
        return owner.equals(stored.optString("owner")) && value != null ? value : new JSONObject();
    }

    private static boolean muted(JSONObject policy, String room) {
        JSONArray muted = policy.optJSONArray("muted");
        if (muted != null) for (int index = 0; index < muted.length(); index++) {
            if (room.equals(muted.optString(index))) return true;
        }
        return false;
    }

    private static boolean allows(JSONObject policy, boolean group, String room) {
        return policy.optBoolean("enabled", true) && policy.optBoolean(group ? "rooms" : "direct", true) && !muted(policy, room);
    }

    private static void render(Context context, NotificationSession binding, String room, JSONObject state,
                               List<JSONObject> history, boolean silent) throws Exception {
        if (!canNotify(context) || AppLock.protectedChat(context, binding.owner, room) ||
            NotificationActionReceiver.protectedDestination(room)) return;
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        boolean group = state.optBoolean("group");
        JSONObject currentPolicy = policy(context, binding.owner);
        if (!allows(currentPolicy, group, room)) return;
        boolean unlocked = !AppLock.enabled(context);
        boolean names = unlocked && currentPolicy.optBoolean("sender", true);
        redact(history, names, unlocked && currentPolicy.optBoolean("previews", true));
        String channel = group ? "group_messages" : "direct_messages";
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O)
            manager.createNotificationChannel(new NotificationChannel(channel, group ? "Group messages" : "Direct messages",
                NotificationManager.IMPORTANCE_HIGH));
        JSONObject tip = history.get(history.size() - 1);
        String title = names ? (group ? state.optString("title", "Whisper") : tip.optString("sender", "Whisper")) : "Whisper";
        IconCompat picture = names ? NotificationAvatar.forId(context, group ? state.optString("roomIcon") : tip.optString("avatar")) : null;
        String id = tip.optString("id");
        long timestamp = tip.optLong("timestamp");
        NotificationCompat.MessagingStyle style = new NotificationCompat.MessagingStyle(new Person.Builder().setName("You").build())
            .setGroupConversation(group);
        if (group && names && !"Whisper".equals(title)) style.setConversationTitle(title);
        Person latestSender = null;
        for (JSONObject item : history) {
            Person.Builder person = new Person.Builder().setName(item.optString("sender", "Whisper"));
            if (!item.optString("senderId").isEmpty()) person.setKey(item.optString("senderId"));
            IconCompat avatar = NotificationAvatar.forId(context, item.optString("avatar"));
            if (avatar != null) person.setIcon(avatar);
            latestSender = person.build();
            style.addMessage(item.optString("body", "New message"), item.optLong("timestamp"), latestSender);
        }
        Intent open = intent(context, MainActivity.class, OPEN, binding, room, id, timestamp)
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent tap = PendingIntent.getActivity(context, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        int inputFlags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S ? PendingIntent.FLAG_MUTABLE : 0;
        NotificationCompat.Action reply = new NotificationCompat.Action.Builder(android.R.drawable.ic_menu_send, "Reply",
            action(context, REPLY, binding, room, id, timestamp, inputFlags))
            .addRemoteInput(new RemoteInput.Builder(INPUT).setLabel("Reply to " + title).build())
            .setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_REPLY)
            .setAuthenticationRequired(true).build();
        NotificationCompat.Action read = new NotificationCompat.Action.Builder(android.R.drawable.checkbox_on_background, "Mark as read",
            action(context, READ, binding, room, id, timestamp, PendingIntent.FLAG_IMMUTABLE))
            .setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_MARK_AS_READ)
            .setAuthenticationRequired(true).build();
        NotificationCompat.Action mute = new NotificationCompat.Action.Builder(android.R.drawable.ic_lock_silent_mode, "Mute",
            action(context, MUTE, binding, room, id, timestamp, PendingIntent.FLAG_IMMUTABLE))
            .setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_MUTE)
            .setAuthenticationRequired(true).build();
        Notification generic = new NotificationCompat.Builder(context, channel).setSmallIcon(R.drawable.ic_notification)
            .setContentTitle("Whisper").setContentText("New message").build();
        NotificationCompat.Builder notification = new NotificationCompat.Builder(context, channel).setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(title).setContentText(tip.optString("body")).setStyle(style).setWhen(timestamp)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE).setPriority(NotificationCompat.PRIORITY_HIGH)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE).setPublicVersion(generic)
            .setOnlyAlertOnce(silent).setContentIntent(tap)
            .setDeleteIntent(action(context, DISMISS, binding, room, id, timestamp, PendingIntent.FLAG_IMMUTABLE));
        if (picture != null) notification.setLargeIcon(picture.getBitmap());
        if (state.optBoolean("encrypted")) notification.addAction(android.R.drawable.ic_menu_send, "Open chat", tap);
        else if (unlocked) {
            if (BuildConfig.MLS_REQUIRED) notification.addAction(android.R.drawable.ic_menu_send, "Open chat", tap);
            else notification.addAction(reply);
            notification.addAction(read).addAction(mute);
        }
        if (names && !tip.optString("senderId").isEmpty()) {
            ConversationShortcut.attach(context, notification, room, title, group ? null : latestSender, picture, open);
        } else ConversationShortcut.remove(context, room);
        manager.notify(room, 0, notification.build());
    }

    private static PendingIntent action(Context context, String action, NotificationSession binding, String room, String id, long timestamp, int flags) {
        return PendingIntent.getBroadcast(context, 0, intent(context, NotificationActionReceiver.class, action, binding, room, id, timestamp),
            flags | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    private static Intent intent(Context context, Class<?> target, String action, NotificationSession binding, String room, String id, long timestamp) {
        return new Intent(context, target).setAction(action)
            .setData(new Uri.Builder().scheme("whisper").authority("notification").appendPath(action)
                .appendPath(binding.lease).appendPath(room).appendPath(id).build())
            .putExtra("lease", binding.lease).putExtra("room", room).putExtra("messageId", id).putExtra("timestamp", timestamp);
    }

    private static boolean canNotify(Context context) {
        return (Build.VERSION.SDK_INT < 33 || context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED)
            && context.getSystemService(NotificationManager.class).areNotificationsEnabled();
    }

    private static JSONObject read(Context context, String room) throws Exception {
        JSONObject saved = new JSONObject(prefs(context).getString("room:" + room, "{}"));
        if (!saved.has("sealed")) return saved;
        return new JSONObject(SessionTokenStore.unseal(PREFS, saved.getString("sealed")));
    }

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private static void save(Context context, String room, JSONObject state, boolean durable) throws Exception {
        SharedPreferences prefs = prefs(context);
        SharedPreferences.Editor edit = prefs.edit();
        long now = System.currentTimeMillis();
        List<Map.Entry<String, ?>> retained = new ArrayList<>(prefs.getAll().entrySet());
        retained.removeIf(entry -> {
            if (entry.getKey().equals("room:" + room)) return true;
            if (updated(entry.getValue()) < now - RETENTION) {
                edit.remove(entry.getKey());
                return true;
            }
            return false;
        });
        retained.sort((a, b) -> Long.compare(updated(b.getValue()), updated(a.getValue())));
        for (int index = 63; index < retained.size(); index++) edit.remove(retained.get(index).getKey());
        edit.putString("room:" + room, new JSONObject().put("updated", now)
            .put("sealed", SessionTokenStore.seal(PREFS, state.toString())).toString());
        if (durable) {
            if (!edit.commit()) throw new IllegalStateException("Notification boundary could not be saved.");
        } else edit.apply();
    }

    private static long updated(Object value) {
        try { return new JSONObject(String.valueOf(value)).optLong("updated"); }
        catch (Exception ignored) { return 0; }
    }

    private static List<JSONObject> history(JSONObject state) {
        JSONArray rows = state.optJSONArray("history");
        List<JSONObject> result = new ArrayList<>();
        if (rows != null) for (int i = 0; i < rows.length(); i++) {
            JSONObject row = rows.optJSONObject(i);
            if (row != null) result.add(row);
        }
        return result;
    }

    private static void redact(List<JSONObject> history, boolean sender, boolean preview) throws Exception {
        for (JSONObject row : history) {
            if (!sender) row.put("sender", "Whisper").put("senderId", "").put("avatar", "");
            if (!preview) row.put("body", "New message");
        }
    }

    private static String text(String value, String fallback) {
        return value == null || value.trim().isEmpty() ? fallback : value;
    }

    private static int compare(long timestamp, String id, JSONObject message) {
        int order = Long.compare(timestamp, message.optLong("timestamp"));
        return order == 0 ? id.compareTo(message.optString("id")) : order;
    }

    private ChatAlerts() {}
}
