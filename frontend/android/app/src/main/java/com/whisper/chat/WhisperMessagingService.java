package com.whisper.chat;

import android.app.KeyguardManager;
import android.content.Context;
import android.os.PowerManager;
import androidx.annotation.NonNull;
import com.capacitorjs.plugins.pushnotifications.MessagingService;
import com.google.firebase.messaging.RemoteMessage;
import java.util.Map;

public class WhisperMessagingService extends MessagingService {
    @Override
    public void onNewToken(@NonNull String token) {
        super.onNewToken(token);
        try {
            NotificationSession binding = NotificationSession.load(this);
            if (binding != null && !token.equals(binding.device)) NotificationActionQueue.rotate(this, binding, token);
        } catch (Exception error) {
            android.util.Log.w("WhisperPush", "Could not queue token refresh.");
        }
    }

    @Override
    public void onMessageReceived(@NonNull RemoteMessage message) {
        try {
            route(this, message.getData(), () -> super.onMessageReceived(message));
        } catch (Exception error) {
            android.util.Log.w("WhisperPush", "Could not display message notification.");
        }
    }

    static void route(Context context, Map<String, String> data, Runnable foregroundDelivery) throws Exception {
        NotificationSession binding = NotificationSession.load(context);
        String room = data.get("room");
        if (binding == null || !binding.owner.equals(data.get("recipientId")) || room == null || room.isEmpty() || room.length() > 128) return;
        if ("read".equals(data.get("operation"))) {
            String id = data.get("throughId");
            if (id != null && id.matches("[0-9a-f]{24}"))
                ChatAlerts.readThrough(context, binding.lease, room, id, Long.parseLong(data.get("throughTimestamp")));
            return;
        }
        if (ChatNotificationPlugin.foregroundFor(binding.owner) &&
                context.getSystemService(PowerManager.class).isInteractive() &&
                !context.getSystemService(KeyguardManager.class).isKeyguardLocked()) {
            foregroundDelivery.run();
        } else ChatAlerts.receive(context, binding, data);
    }
}
