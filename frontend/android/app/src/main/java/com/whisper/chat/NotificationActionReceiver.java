package com.whisper.chat;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import androidx.core.app.RemoteInput;
import java.util.List;

public class NotificationActionReceiver extends BroadcastReceiver {
    static boolean protectedDestination(String room) {
        return room.trim().matches("(?i)(?:mls-fixture-.*|mls:.*|matrix:.*|![^\\s:]+:.*|![\\w-]{43})");
    }
    @Override
    public void onReceive(Context context, Intent intent) {
        String action = intent.getAction();
        if (action == null || intent.getData() == null || !"whisper".equals(intent.getData().getScheme()) ||
                !"notification".equals(intent.getData().getAuthority())) return;
        List<String> parts = intent.getData().getPathSegments();
        if (parts.size() != 4 || !action.equals(parts.get(0))) return;
        String lease = parts.get(1), room = parts.get(2), messageId = parts.get(3);
        if (room.isEmpty() || room.length() > 128 || !messageId.matches("[0-9a-f]{24}")) return;
        try {
            if (ChatAlerts.DISMISS.equals(action)) {
                ChatAlerts.dismiss(context, lease, room, messageId);
                return;
            }
            boolean reply = ChatAlerts.REPLY.equals(action);
            boolean mute = ChatAlerts.MUTE.equals(action);
            if (!reply && !mute && !ChatAlerts.READ.equals(action)) return;
            if ((BuildConfig.MLS_REQUIRED && reply) || protectedDestination(room) || AppLock.enabled(context)) {
                ChatAlerts.status(context, lease, room, messageId, "Open Whisper to continue");
                return;
            }
            NotificationSession binding = NotificationSession.load(context);
            if (binding == null || !binding.lease.equals(lease) || AppLock.protectedChat(context, binding.owner, room)) return;
            Bundle results = reply ? RemoteInput.getResultsFromIntent(intent) : null;
            CharSequence input = results == null ? null : results.getCharSequence(ChatAlerts.INPUT);
            String text = input == null ? "" : input.toString().trim();
            if (reply && (text.isEmpty() || text.length() > 2000)) return;
            NotificationActionQueue.add(context, binding, reply ? "reply" : mute ? "mute" : "read", room, messageId,
                intent.getLongExtra("timestamp", 0), text);
            ChatAlerts.status(context, lease, room, messageId, reply ? "Reply queued" : mute ? "Mute queued" : "Mark as read queued");
        } catch (Exception error) {
            ChatAlerts.status(context, lease, room, messageId, "Could not queue. Open Whisper.");
        }
    }
}
