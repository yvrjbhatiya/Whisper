package com.whisper.chat;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;
import org.json.JSONObject;

final class NotificationPreview {
    static Map<String, String> load(NotificationSession binding, Map<String, String> push, boolean allowed) {
        Map<String, String> data = new HashMap<>(push);
        String ticket = data.remove("ticket");
        data.put("sender", "0");
        data.put("preview", "0");
        if (!allowed || ticket == null || !ticket.matches("[a-f0-9]{64}")) return data;
        HttpURLConnection connection = null;
        try {
            JSONObject request = new JSONObject().put("ticket", ticket).put("room", data.get("room"))
                .put("messageId", data.get("messageId")).put("timestamp", data.get("timestamp"));
            connection = (HttpURLConnection) new URL(binding.origin + "/api/messages/notification-preview").openConnection();
            connection.setInstanceFollowRedirects(false);
            connection.setUseCaches(false);
            connection.setRequestMethod("POST");
            connection.setConnectTimeout(2000);
            connection.setReadTimeout(2500);
            connection.setRequestProperty("Authorization", "Bearer " + binding.credential);
            connection.setRequestProperty("Content-Type", "application/json; charset=utf-8");
            connection.setDoOutput(true);
            try (OutputStream out = connection.getOutputStream()) {
                out.write(request.toString().getBytes(StandardCharsets.UTF_8));
            }
            int status = connection.getResponseCode();
            if (status == 204 || status == 401 || status == 403) return null;
            if (status != 200) return data;
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            try (InputStream in = connection.getInputStream()) {
                byte[] buffer = new byte[1024];
                int count;
                while ((count = in.read(buffer)) != -1) {
                    if (bytes.size() + count > 8192) return data;
                    bytes.write(buffer, 0, count);
                }
            }
            JSONObject response = new JSONObject(bytes.toString("UTF-8"));
            for (String key : new String[]{"kind", "title", "senderName", "senderId", "senderAvatar", "roomIcon", "body"})
                data.put(key, response.optString(key, ""));
            data.put("sender", response.optBoolean("sender") ? "1" : "0");
            data.put("preview", response.optBoolean("preview") ? "1" : "0");
        } catch (Exception ignored) {
            data.put("sender", "0");
            data.put("preview", "0");
        } finally {
            if (connection != null) connection.disconnect();
        }
        return data;
    }

    private NotificationPreview() {}
}
