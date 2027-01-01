package com.whisper.chat;

import android.content.Context;
import android.net.Uri;
import androidx.annotation.NonNull;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import java.io.IOException;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import org.json.JSONObject;

public class NotificationActionWorker extends Worker {
    private static final Object TOKEN_REFRESH = new Object();
    public NotificationActionWorker(@NonNull Context context, @NonNull WorkerParameters parameters) {
        super(context, parameters);
    }

    @NonNull
    @Override
    public Result doWork() {
        String id = getInputData().getString("id");
        if (id == null) return Result.failure();
        Context context = getApplicationContext();
        JSONObject job;
        NotificationSession binding;
        try {
            job = NotificationActionQueue.load(context, id);
            if (job == null) return Result.success();
            binding = NotificationSession.load(context);
            String scheduled = getInputData().getString("lease");
            if (binding == null || !binding.lease.equals(job.getString("lease")) ||
                    (scheduled != null && !scheduled.equals(binding.lease)) || job.optBoolean("failed")) return Result.success();
        } catch (Exception error) {
            return Result.failure();
        }
        if (exhausted(job)) return fail(id, job, "Action expired. Open Whisper.");
        try {
            if (isStopped()) return Result.retry();
            String action = job.getString("action");
            if ("refreshToken".equals(action)) {
                synchronized (TOKEN_REFRESH) {
                    NotificationSession latest = NotificationSession.load(context);
                    if (latest == null || !latest.lease.equals(binding.lease) || NotificationActionQueue.load(context, id) == null)
                        return Result.success();
                    String device = job.getString("device");
                    if (!device.equals(latest.device)) {
                        int status = post(latest, "/users/notification-token", new JSONObject().put("token", device));
                        if (status / 100 != 2) return rejected(id, job, status);
                        NotificationSession.updateDevice(context, latest, device);
                    }
                    return finish(context, id, job, true);
                }
            }
            String room = job.getString("room");
            if (NotificationActionReceiver.protectedDestination(room)) return fail(id, job, "Unsupported chat. Open Whisper.");
            if (AppLock.protectedChat(context, binding.owner, room)) return Result.retry();
            if ("mute".equals(action)) {
                int status = post(binding, "/rooms/" + Uri.encode(room) + "/notification-mute", new JSONObject());
                if (status / 100 != 2) return rejected(id, job, status);
                ChatAlerts.muted(context, binding, room);
                return finish(context, id, job, true);
            }
            String target = job.getString("messageId");
            if ("reply".equals(action) && !job.optBoolean("replySent")) {
                if (BuildConfig.MLS_REQUIRED) return fail(id, job, "Old reply held. Open Whisper to send securely.");
                JSONObject reply = new JSONObject().put("room", room).put("text", job.getString("text"))
                    .put("clientMessageId", id).put("replyToId", target);
                int status = post(binding, "/messages/notification-reply", reply);
                if (status / 100 != 2) return rejected(id, job, status);
                NotificationActionQueue.markSent(context, id, job);
            }
            if (!"reply".equals(action) && !"read".equals(action)) return finish(context, id, job, false);
            if (isStopped()) return Result.retry();
            NotificationSession current = NotificationSession.load(context);
            if (current == null || !current.lease.equals(binding.lease)) return Result.success();
            int status = post(current, "/rooms/" + Uri.encode(room) + "/mark-read", new JSONObject().put("messageId", target));
            if (status / 100 != 2) return rejected(id, job, status);
            ChatAlerts.readThrough(context, binding.lease, room, target, job.getLong("timestamp"));
            return finish(context, id, job, true);
        } catch (IOException error) {
            return retry(id, job);
        } catch (Exception error) {
            return fail(id, job, "Could not finish. Open Whisper.");
        }
    }

    private boolean exhausted(JSONObject job) {
        return getRunAttemptCount() >= NotificationActionQueue.MAX_ATTEMPTS ||
            System.currentTimeMillis() - job.optLong("created") >= NotificationActionQueue.MAX_AGE;
    }

    private Result rejected(String id, JSONObject job, int status) {
        if (status == 408 || status == 425 || status == 429 || status >= 500) return retry(id, job);
        if (status == 401 && getRunAttemptCount() < 2) return retry(id, job);
        return fail(id, job, status == 401 ? "Session expired. Open Whisper." : "Could not finish. Open Whisper.");
    }

    private Result retry(String id, JSONObject job) {
        if (getRunAttemptCount() + 1 >= NotificationActionQueue.MAX_ATTEMPTS || exhausted(job))
            return fail(id, job, "Action expired. Open Whisper.");
        return Result.retry();
    }

    private Result fail(String id, JSONObject job, String reason) {
        ChatAlerts.status(getApplicationContext(), job.optString("lease"), job.optString("room", null),
            job.optString("messageId"), job.optBoolean("replySent") ? "Reply sent. Open Whisper to mark as read." : reason);
        return finish(getApplicationContext(), id, job, false);
    }

    private static Result finish(Context context, String id, JSONObject job, boolean success) {
        try { NotificationActionQueue.finish(context, id, job.optString("lease"), success); }
        catch (Exception ignored) { return Result.retry(); }
        return success ? Result.success() : Result.failure();
    }

    private static int post(NotificationSession binding, String path, JSONObject body) throws IOException {
        HttpURLConnection connection = (HttpURLConnection) new URL(binding.origin + "/api" + path).openConnection();
        try {
            connection.setInstanceFollowRedirects(false);
            connection.setRequestMethod("POST");
            connection.setConnectTimeout(10000);
            connection.setReadTimeout(15000);
            connection.setRequestProperty("Authorization", "Bearer " + binding.credential);
            connection.setRequestProperty("Content-Type", "application/json; charset=utf-8");
            connection.setDoOutput(true);
            byte[] bytes = body.toString().getBytes(StandardCharsets.UTF_8);
            connection.setFixedLengthStreamingMode(bytes.length);
            try (OutputStream output = connection.getOutputStream()) { output.write(bytes); }
            return connection.getResponseCode();
        } finally {
            connection.disconnect();
        }
    }
}
