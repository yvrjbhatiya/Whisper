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
        if (NotificationActionReceiver.protectedDestination(room)) return;
        if ("mls-v1".equals(data.get("protocol"))) {
            if (AppLock.protectedChat(context, binding.owner, room)) return;
            if (foreground(context, binding.owner)) foregroundDelivery.run();
            else if (ChatAlerts.accepts(context, binding, data)) ChatAlerts.receive(context, binding, data);
            return;
        }
        if (!"legacy".equals(data.getOrDefault("protocol", "legacy"))) return;
        if (AppLock.protectedChat(context, binding.owner, room)) return;
        if ("read".equals(data.get("operation"))) {
            String id = data.get("throughId");
            if (id != null && id.matches("[0-9a-f]{24}"))
                ChatAlerts.readThrough(context, binding.lease, room, id, Long.parseLong(data.get("throughTimestamp")));
            return;
        }
        if (foreground(context, binding.owner)) {
            foregroundDelivery.run();
            return;
        }
        if (!ChatAlerts.accepts(context, binding, data)) return;
        Map<String, String> preview = NotificationPreview.load(binding, data, !AppLock.enabled(context));
        if (preview == null || !NotificationSession.isCurrent(context, binding.lease)) return;
        if (foreground(context, binding.owner)) foregroundDelivery.run();
        else ChatAlerts.receive(context, binding, preview);
    }

    private static boolean foreground(Context context, String owner) {
        return ChatNotificationPlugin.foregroundFor(owner) &&
                context.getSystemService(PowerManager.class).isInteractive() &&
                !context.getSystemService(KeyguardManager.class).isKeyguardLocked();
    }
}
