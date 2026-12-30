package com.whisper.chat;

import android.content.Context;
import android.content.Intent;
import android.content.pm.ShortcutInfo;
import android.content.pm.ShortcutManager;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import androidx.core.app.Person;
import androidx.core.graphics.drawable.IconCompat;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.UUID;

final class ConversationShortcut {
    private static final String PREFIX = "whisper-alert-";

    private static String id(String room) {
        return PREFIX + UUID.nameUUIDFromBytes(room.getBytes(StandardCharsets.UTF_8));
    }

    static void attach(Context context, NotificationCompat.Builder notification, String room,
                       String title, Person sender, IconCompat icon, Intent open) {
        if (Build.VERSION.SDK_INT < 30) return;
        try {
            ShortcutManager manager = context.getSystemService(ShortcutManager.class);
            String id = id(room);
            ShortcutInfo.Builder shortcut = new ShortcutInfo.Builder(context, id)
                .setShortLabel(title).setIntent(new Intent(open)).setLongLived(true);
            if (sender != null) shortcut.setPerson(sender.toAndroidPerson());
            if (icon != null) shortcut.setIcon(icon.toIcon(context));
            manager.enableShortcuts(Collections.singletonList(id));
            manager.pushDynamicShortcut(shortcut.build());
            notification.setShortcutId(id);
        } catch (RuntimeException ignored) {
            // MessagingStyle remains usable when the OS refuses a conversation shortcut.
        }
    }

    static void remove(Context context, String room) {
        if (Build.VERSION.SDK_INT < 30) return;
        try {
            ShortcutManager manager = context.getSystemService(ShortcutManager.class);
            List<String> ids = new ArrayList<>();
            if (room != null) ids.add(id(room));
            else for (ShortcutInfo shortcut : manager.getShortcuts(ShortcutManager.FLAG_MATCH_DYNAMIC | ShortcutManager.FLAG_MATCH_CACHED | ShortcutManager.FLAG_MATCH_PINNED)) {
                if (shortcut.getId().startsWith(PREFIX)) ids.add(shortcut.getId());
            }
            if (!ids.isEmpty()) {
                manager.disableShortcuts(ids);
                manager.removeDynamicShortcuts(ids);
                manager.removeLongLivedShortcuts(ids);
            }
        } catch (RuntimeException ignored) {}
    }

    private ConversationShortcut() {}
}
