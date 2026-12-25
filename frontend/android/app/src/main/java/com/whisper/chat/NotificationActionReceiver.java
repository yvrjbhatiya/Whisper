package com.whisper.chat;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.util.Log;
import androidx.core.app.RemoteInput;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONObject;

public class NotificationActionReceiver extends BroadcastReceiver {
    private static final String TAG = "WhisperNotifAction";
    private static final String API = "https://whisper-593j.onrender.com/api";
    private static final ExecutorService executor = Executors.newSingleThreadExecutor();

    @Override
    public void onReceive(Context context, Intent intent) {
        String room = intent.getStringExtra("room");
        if (room == null || room.isEmpty()) return;
        String action = intent.getAction();
        String text = null;
        if ("com.whisper.chat.NOTIFICATION_REPLY".equals(action)) {
            Bundle results = RemoteInput.getResultsFromIntent(intent);
            if (results != null) text = String.valueOf(results.getCharSequence("reply_text", "")).trim();
            if (text == null || text.isEmpty()) return;
        } else if (!"com.whisper.chat.NOTIFICATION_READ".equals(action)) return;

        String replyText = text;
        BroadcastReceiver.PendingResult pending = goAsync();
        executor.execute(() -> {
            try {
                String token = SessionTokenStore.load(context);
                if (token.isEmpty()) return;
                String path = "com.whisper.chat.NOTIFICATION_REPLY".equals(action)
                    ? "/messages/notification-reply" : "/rooms/" + encode(room) + "/mark-read";
                JSONObject body = new JSONObject();
                if ("com.whisper.chat.NOTIFICATION_REPLY".equals(action)) {
                    body.put("room", room);
                    body.put("text", replyText);
                }
                HttpURLConnection connection = (HttpURLConnection) new URL(API + path).openConnection();
                connection.setRequestMethod("POST");
                connection.setConnectTimeout(12000);
                connection.setReadTimeout(20000);
                connection.setRequestProperty("Authorization", "Bearer " + token);
                connection.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                if ("com.whisper.chat.NOTIFICATION_REPLY".equals(action)) {
                    connection.setDoOutput(true);
                    try (OutputStream output = connection.getOutputStream()) {
                        output.write(body.toString().getBytes(StandardCharsets.UTF_8));
                    }
                }
                int status = connection.getResponseCode();
                if (status >= 200 && status < 300) {
                    android.app.NotificationManager manager = (android.app.NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
                    if (manager != null) manager.cancel(room.hashCode());
                } else if (status == 401) {
                    Log.w(TAG, "Notification action needs a fresh sign-in.");
                } else {
                    Log.w(TAG, "Notification action failed with HTTP " + status);
                }
                connection.disconnect();
            } catch (Exception error) {
                Log.e(TAG, "Could not complete notification action", error);
            } finally {
                pending.finish();
            }
        });
    }

    private static String encode(String value) {
        try { return java.net.URLEncoder.encode(value, "UTF-8"); }
        catch (Exception ignored) { return value; }
    }
}
