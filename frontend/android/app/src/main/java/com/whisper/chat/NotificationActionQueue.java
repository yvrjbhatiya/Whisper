package com.whisper.chat;

import android.content.Context;
import android.content.SharedPreferences;
import androidx.work.BackoffPolicy;
import androidx.work.Constraints;
import androidx.work.Data;
import androidx.work.ExistingWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.OneTimeWorkRequest;
import androidx.work.WorkManager;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import org.json.JSONObject;

final class NotificationActionQueue {
    static final String TAG = "whisper_notification_action";
    static final String PREFS = "whisper_notification_queue";
    static final long MAX_AGE = 24 * 60 * 60 * 1000L;
    static final int MAX_ATTEMPTS = 8;
    private static final String ALIAS = "whisper_notification_queue";

    static synchronized void add(Context context, NotificationSession binding, String action, String room,
                                 String messageId, long timestamp, String text) throws Exception {
        if (!NotificationSession.isCurrent(context, binding.lease)) return;
        JSONObject job = new JSONObject().put("lease", binding.lease).put("action", action)
            .put("room", room).put("messageId", messageId).put("timestamp", timestamp)
            .put("text", text).put("owner", binding.owner).put("origin", binding.origin);
        enqueue(context, job);
    }

    static synchronized void rotate(Context context, NotificationSession binding, String device) throws Exception {
        if (!NotificationSession.isCurrent(context, binding.lease)) return;
        for (String id : prefs(context).getAll().keySet()) {
            try {
                JSONObject old = load(context, id);
                if (old != null && "refreshToken".equals(old.optString("action"))) remove(context, id);
            } catch (Exception ignored) { remove(context, id); }
        }
        enqueue(context, new JSONObject().put("lease", binding.lease).put("action", "refreshToken").put("device", device));
    }

    private static void enqueue(Context context, JSONObject job) throws Exception {
        String id = UUID.randomUUID().toString();
        prune(context, job.getString("lease"));
        if (prefs(context).getAll().size() >= 64) throw new IllegalStateException("Notification queue is full.");
        job.put("created", System.currentTimeMillis());
        save(context, id, job);
        schedule(context, id, job.getString("lease"));
    }

    static synchronized void recover(Context context, String lease) {
        try {
            NotificationSession binding = NotificationSession.load(context);
            if (binding != null && binding.lease.equals(lease)) recover(context, binding);
        } catch (Exception ignored) {}
    }

    static synchronized void recover(Context context, NotificationSession binding) {
        prune(context, binding.lease);
        for (String id : prefs(context).getAll().keySet()) {
            try {
                JSONObject job = load(context, id);
                if (job == null) continue;
                if (!binding.lease.equals(job.optString("lease"))) {
                    if (!isUnsentReply(job) || !binding.owner.equals(job.optString("owner")) ||
                            !binding.origin.equals(job.optString("origin"))) continue;
                    job.put("lease", binding.lease).put("created", System.currentTimeMillis()).remove("failed");
                    save(context, id, job);
                }
                if (!job.optBoolean("failed")) schedule(context, id, binding.lease);
            } catch (Exception ignored) {}
        }
    }

    static synchronized void park(Context context, NotificationSession old) throws Exception {
        if (old == null) return;
        WorkManager manager = WorkManager.getInstance(context);
        for (String id : prefs(context).getAll().keySet()) {
            JSONObject job = load(context, id);
            if (job == null || !old.lease.equals(job.optString("lease"))) continue;
            manager.cancelUniqueWork("whisper-notification:" + id + ":" + old.lease);
            manager.cancelUniqueWork("whisper-notification:" + id);
            if (isUnsentReply(job)) save(context, id, job.put("owner", old.owner).put("origin", old.origin));
            else remove(context, id);
        }
    }

    static synchronized void discardAccount(Context context, String owner) throws Exception {
        for (String id : prefs(context).getAll().keySet()) {
            JSONObject job = load(context, id);
            if (job != null && owner.equals(job.optString("owner"))) remove(context, id);
        }
    }

    static synchronized void finish(Context context, String id, String lease, boolean success) throws Exception {
        JSONObject saved = load(context, id);
        if (saved == null || !lease.equals(saved.optString("lease"))) return;
        if (!success && isUnsentReply(saved)) save(context, id, saved.put("failed", true));
        else remove(context, id);
    }

    static synchronized JSONObject load(Context context, String id) throws Exception {
        String value = prefs(context).getString(id, "");
        return value.isEmpty() ? null : new JSONObject(SessionTokenStore.unseal(ALIAS, value));
    }

    static synchronized void markSent(Context context, String id, JSONObject job) throws Exception {
        if (NotificationSession.isCurrent(context, job.getString("lease"))) {
            save(context, id, job.put("replySent", true));
        }
    }

    static synchronized void remove(Context context, String id) {
        prefs(context).edit().remove(id).apply();
    }

    static synchronized void clear(Context context) {
        prefs(context).edit().clear().commit();
        WorkManager.getInstance(context).cancelAllWorkByTag(TAG);
    }

    private static void prune(Context context, String lease) {
        long now = System.currentTimeMillis();
        for (String id : prefs(context).getAll().keySet()) {
            try {
                JSONObject job = load(context, id);
                if (job != null && isUnsentReply(job)) continue;
                if (job != null && job.optString("lease").equals(lease) && now - job.optLong("created") <= MAX_AGE) continue;
            } catch (Exception ignored) { continue; }
            remove(context, id);
        }
    }

    private static void save(Context context, String id, JSONObject job) throws Exception {
        if (!prefs(context).edit().putString(id, SessionTokenStore.seal(ALIAS, job.toString())).commit())
            throw new IllegalStateException("Notification queue could not be saved.");
    }

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private static boolean isUnsentReply(JSONObject job) {
        return "reply".equals(job.optString("action")) && !job.optBoolean("replySent");
    }

    private static void schedule(Context context, String id, String lease) {
        OneTimeWorkRequest work = new OneTimeWorkRequest.Builder(NotificationActionWorker.class)
            .setInputData(new Data.Builder().putString("id", id).putString("lease", lease).build())
            .setConstraints(new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 15, TimeUnit.SECONDS)
            .addTag(TAG).build();
        WorkManager.getInstance(context).enqueueUniqueWork("whisper-notification:" + id + ":" + lease, ExistingWorkPolicy.KEEP, work);
    }

    private NotificationActionQueue() {}
}
