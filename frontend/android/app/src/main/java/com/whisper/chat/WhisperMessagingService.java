package com.whisper.chat;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;
import androidx.core.app.RemoteInput;
import com.capacitorjs.plugins.pushnotifications.MessagingService;
import com.google.firebase.messaging.RemoteMessage;

public class WhisperMessagingService extends MessagingService {
    private static final String CHANNEL_ID = "messages";
    private static final String ACTION_REPLY = "com.whisper.chat.NOTIFICATION_REPLY";
    private static final String ACTION_READ = "com.whisper.chat.NOTIFICATION_READ";

    @Override
    public void onMessageReceived(@NonNull RemoteMessage message) {
        super.onMessageReceived(message);
        String room = message.getData().get("room");
        if (room == null || room.isEmpty()) return;
        showMessageNotification(room, message.getData().get("title"));
    }

    private void showMessageNotification(String room, String title) {
        NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(CHANNEL_ID, "Messages", NotificationManager.IMPORTANCE_HIGH);
            channel.setDescription("Whisper message alerts");
            manager.createNotificationChannel(channel);
        }
        int id = room.hashCode();
        Intent open = new Intent(this, MainActivity.class).putExtra("room", room).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent contentIntent = PendingIntent.getActivity(this, id, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        Intent replyIntent = new Intent(this, NotificationActionReceiver.class).setAction(ACTION_REPLY).putExtra("room", room);
        PendingIntent replyPending = PendingIntent.getBroadcast(this, id * 3 + 1, replyIntent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_MUTABLE);
        RemoteInput replyInput = new RemoteInput.Builder("reply_text").setLabel("Reply to " + safeTitle(title)).build();
        NotificationCompat.Action reply = new NotificationCompat.Action.Builder(android.R.drawable.ic_menu_send, "Reply", replyPending).addRemoteInput(replyInput).setAllowGeneratedReplies(true).build();

        Intent readIntent = new Intent(this, NotificationActionReceiver.class).setAction(ACTION_READ).putExtra("room", room);
        PendingIntent readPending = PendingIntent.getBroadcast(this, id * 3 + 2, readIntent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        NotificationCompat.Action markRead = new NotificationCompat.Action.Builder(android.R.drawable.checkbox_on_background, "Mark as read", readPending).build();

        NotificationCompat.MessagingStyle style = new NotificationCompat.MessagingStyle(safeTitle(title))
            .addMessage("New message", System.currentTimeMillis(), safeTitle(title));
        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(safeTitle(title))
            .setContentText("New message")
            .setStyle(style)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setContentIntent(contentIntent)
            .addAction(reply)
            .addAction(markRead);
        manager.notify(id, builder.build());
    }

    private static String safeTitle(String title) {
        return title == null || title.trim().isEmpty() ? "Whisper" : title.trim();
    }
}
