package com.whisper.chat;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationManager;
import android.app.KeyguardManager;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.os.PowerManager;
import android.service.notification.StatusBarNotification;
import androidx.core.app.RemoteInput;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.util.HashMap;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import static org.junit.Assert.*;
import static org.junit.Assume.assumeTrue;

@RunWith(AndroidJUnit4.class)
public class ChatNotificationTest {
    private static final String ORIGIN = "https://127.0.0.1:9";
    private static final String A = "aaaaaaaaaaaaaaaaaaaaaaaa";
    private static final String B = "bbbbbbbbbbbbbbbbbbbbbbbb";
    private static final String ROOM = "Équipe 🌙";
    private Context context;
    private NotificationManager manager;
    private NotificationSession binding;

    @Before
    public void prepare() throws Exception {
        context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        manager = context.getSystemService(NotificationManager.class);
        if (Build.VERSION.SDK_INT >= 33) InstrumentationRegistry.getInstrumentation().getUiAutomation()
            .grantRuntimePermission(context.getPackageName(), Manifest.permission.POST_NOTIFICATIONS);
        clear();
        NotificationSession.set(context, "alice", "signed-in-session", "device", "wn_" + "a".repeat(64), ORIGIN);
        binding = NotificationSession.load(context);
    }

    @After
    public void clear() throws Exception {
        NotificationSession.set(context, "", "", "", "", "");
        NotificationActionQueue.clear(context);
        ChatAlerts.clear(context);
    }

    @Test
    public void groupsAndOrdersMessagesAndKeepsNewerMessagesAfterRead() throws Exception {
        long now = System.currentTimeMillis();
        ChatAlerts.receive(context, binding, payload(B, now, "Second"));
        ChatAlerts.receive(context, binding, payload(A, now, "First"));
        ChatAlerts.receive(context, binding, payload(A, now, "Duplicate"));
        Notification alert = awaitMessages(2);
        assertNotNull(alert);
        assertEquals(2, alert.extras.getParcelableArray(Notification.EXTRA_MESSAGES).length);
        Bundle latest = (Bundle) alert.extras.getParcelableArray(Notification.EXTRA_MESSAGES)[1];
        assertEquals("Second", String.valueOf(latest.getCharSequence("text")));
        assertEquals("New message", String.valueOf(alert.publicVersion.extras.getCharSequence(Notification.EXTRA_TEXT)));
        assertEquals("Open chat", alert.actions[0].title.toString());
        assertNull(alert.actions[0].getRemoteInputs());
        assertEquals("Mark as read", alert.actions[1].title.toString());
        assertEquals("Mute", alert.actions[2].title.toString());
        if (Build.VERSION.SDK_INT >= 31) {
            assertTrue(alert.actions[1].isAuthenticationRequired());
            assertTrue(alert.actions[2].isAuthenticationRequired());
        }
        ChatAlerts.readThrough(context, binding.lease, ROOM, A, now);
        assertNotNull(awaitMessages(1));
        ChatAlerts.readThrough(context, binding.lease, ROOM, B, now);
        ChatAlerts.receive(context, binding, payload(A, now, "Late copy"));
        assertNull(awaitMessages(0));
    }

    @Test
    public void protectedRoomsNeverUseLegacyNotifications() throws Exception {
        for (String room : new String[]{"mls-fixture-test", "mls:room", "matrix:room", "!old:example.org"}) {
            Map<String,String> push = payload(A, System.currentTimeMillis(), "private");
            push.put("room",room);
            assertTrue(NotificationActionReceiver.protectedDestination(room));
            WhisperMessagingService.route(context, push, () -> fail("Unexpected legacy push"));
            assertNull(alert());
        }
    }

    @Test
    public void routesForegroundMessagesToCapacitorAndDropsOtherAccounts() throws Exception {
        assumeTrue(context.getSystemService(PowerManager.class).isInteractive() &&
            !context.getSystemService(KeyguardManager.class).isKeyguardLocked());
        ChatNotificationPlugin.activityResumed(true);
        ChatNotificationPlugin.foregroundAccount(binding.owner);
        try {
            java.util.concurrent.atomic.AtomicInteger delivered = new java.util.concurrent.atomic.AtomicInteger();
            WhisperMessagingService.route(context, payload(A, System.currentTimeMillis(), "Foreground"), delivered::incrementAndGet);
            Map<String, String> stale = payload(B, System.currentTimeMillis(), "Other account");
            stale.put("recipientId", "bob");
            WhisperMessagingService.route(context, stale, () -> fail("Wrong recipient"));
            assertEquals(1, delivered.get());
            assertNull(alert());
        } finally {
            ChatNotificationPlugin.activityResumed(false);
            ChatNotificationPlugin.foregroundAccount("");
        }
    }

    @Test
    public void privateDirectAlertUsesSenderAvatarAndIndependentPrivacy() throws Exception {
        long now = System.currentTimeMillis();
        Map<String, String> push = payload(A, now, "Private detail");
        push.put("kind", "direct");
        push.put("senderId", "sender");
        ChatAlerts.receive(context, binding, push);
        Notification alert = awaitMessages(1);
        assertNotNull(alert.getLargeIcon());
        assertNull(alert.extras.getCharSequence(Notification.EXTRA_CONVERSATION_TITLE));
        Bundle message = (Bundle) alert.extras.getParcelableArray(Notification.EXTRA_MESSAGES)[0];
        assertEquals("Alice", String.valueOf(message.getCharSequence("sender")));
        assertFalse(context.getSharedPreferences("whisper_notifications", Context.MODE_PRIVATE)
            .getString("room:" + ROOM, "").contains("Private detail"));
        ChatAlerts.setPolicy(context, binding.owner, new JSONObject().put("sender", false));
        assertNull(awaitMessages(0));
        ChatAlerts.receive(context, binding, push);
        Notification anonymous = awaitMessages(1);
        assertNull(anonymous.getLargeIcon());
        Bundle hidden = (Bundle) anonymous.extras.getParcelableArray(Notification.EXTRA_MESSAGES)[0];
        assertEquals("Whisper", String.valueOf(hidden.getCharSequence("sender")));
        assertEquals("Private detail", String.valueOf(hidden.getCharSequence("text")));
        ChatAlerts.muted(context, binding, ROOM);
        assertNull(awaitMessages(0));
        assertFalse(ChatAlerts.accepts(context, binding, payload(B, now + 1, "Muted")));
    }

    @Test
    public void unsignedPushNeverSuppliesPrivateContent() throws Exception {
        WhisperMessagingService.route(context, payload(A, System.currentTimeMillis(), "Not verified"), () -> fail("Background push"));
        Bundle message = (Bundle) awaitMessages(1).extras.getParcelableArray(Notification.EXTRA_MESSAGES)[0];
        assertEquals("New message", String.valueOf(message.getCharSequence("text")));
    }

    @Test
    public void honorsMutedRoomsAndRedactsPreviewsWithAccountPolicy() throws Exception {
        long now = System.currentTimeMillis();
        ChatAlerts.setPolicy(context, binding.owner, new JSONObject().put("muted", new JSONArray().put(ROOM)));
        ChatAlerts.receive(context, binding, payload(A, now, "Muted"));
        SystemClock.sleep(150);
        assertNull(alert());
        ChatAlerts.setPolicy(context, binding.owner, new JSONObject().put("previews", false));
        ChatAlerts.receive(context, binding, payload(B, now, "Confidential"));
        Bundle visible = (Bundle) awaitMessages(1).extras.getParcelableArray(Notification.EXTRA_MESSAGES)[0];
        assertEquals("New message", String.valueOf(visible.getCharSequence("text")));
        ChatAlerts.setPolicy(context, binding.owner, new JSONObject().put("muted", new JSONArray().put(ROOM)));
        assertNull(awaitMessages(0));
        ChatAlerts.readThrough(context, binding.lease, ROOM, A, now);
        SystemClock.sleep(150);
        assertNull(alert());
    }

    @Test
    public void encryptedPushHasOnlyGenericOpenAction() throws Exception {
        Map<String,String> push = payload(A, System.currentTimeMillis(), "Never display this");
        push.put("protocol", "mls-v1");
        ChatAlerts.receive(context, binding, push);
        Notification alert = awaitMessages(1);
        assertNotNull(alert);
        assertEquals(1, alert.actions.length);
        assertEquals("Open chat", alert.actions[0].title.toString());
        assertNull(alert.actions[0].getRemoteInputs());
        Bundle latest = (Bundle) alert.extras.getParcelableArray(Notification.EXTRA_MESSAGES)[0];
        assertEquals("New message", String.valueOf(latest.getCharSequence("text")));
    }

    @Test
    public void rejectsStaleInlineReplyIntent() throws Exception {
        Intent reply = new Intent(ChatAlerts.REPLY).setData(new Uri.Builder().scheme("whisper").authority("notification")
            .appendPath(ChatAlerts.REPLY).appendPath(binding.lease).appendPath(ROOM).appendPath(A).build())
            .putExtra("timestamp", System.currentTimeMillis());
        Bundle input = new Bundle();
        input.putCharSequence(ChatAlerts.INPUT, "Secret reply");
        RemoteInput.addResultsToIntent(new RemoteInput[]{new RemoteInput.Builder(ChatAlerts.INPUT).build()}, reply, input);
        new NotificationActionReceiver().onReceive(context, reply);
        assertTrue(context.getSharedPreferences(NotificationActionQueue.PREFS, Context.MODE_PRIVATE).getAll().isEmpty());
    }

    @Test
    public void protectsQueuedReplyAndPreservesProgressDuringCredentialRenewal() throws Exception {
        NotificationActionQueue.add(context, binding, "reply", ROOM, A, System.currentTimeMillis(), "Secret reply");
        Map<String, ?> values = context.getSharedPreferences(NotificationActionQueue.PREFS, Context.MODE_PRIVATE).getAll();
        assertEquals(1, values.size());
        String id = values.keySet().iterator().next();
        assertFalse(values.get(id).toString().contains("Secret reply"));
        JSONObject saved = NotificationActionQueue.load(context, id);
        assertEquals("Secret reply", saved.getString("text"));
        NotificationActionQueue.markSent(context, id, saved);
        NotificationSession.set(context, binding.owner, binding.session, "rotated-device", "wn_" + "b".repeat(64), ORIGIN);
        assertEquals(binding.lease, NotificationSession.load(context).lease);
        assertTrue(NotificationActionQueue.load(context, id).getBoolean("replySent"));
        NotificationSession.set(context, "bob", "other-session", "device", "wn_" + "c".repeat(64), ORIGIN);
        assertFalse(NotificationSession.isCurrent(context, binding.lease));
        NotificationActionQueue.recover(context, NotificationSession.load(context).lease);
        assertNull(NotificationActionQueue.load(context, id));
    }

    @Test
    public void pausedReplyResumesOnlyForTheOriginalAccount() throws Exception {
        NotificationActionQueue.add(context, binding, "reply", ROOM, A, System.currentTimeMillis(), "Retain my draft");
        String id = context.getSharedPreferences(NotificationActionQueue.PREFS, Context.MODE_PRIVATE).getAll().keySet().iterator().next();
        NotificationSession.set(context, "", "", "", "", "");
        NotificationActionQueue.park(context, binding);
        assertEquals("Retain my draft", NotificationActionQueue.load(context, id).getString("text"));
        NotificationSession.set(context, "bob", "other-session", "device", "wn_" + "c".repeat(64), ORIGIN);
        NotificationSession other = NotificationSession.load(context);
        NotificationActionQueue.recover(context, other);
        assertEquals(binding.lease, NotificationActionQueue.load(context, id).getString("lease"));
        NotificationSession.set(context, "alice", "new-session", "device", "wn_" + "d".repeat(64), ORIGIN);
        NotificationSession restored = NotificationSession.load(context);
        NotificationActionQueue.recover(context, restored);
        assertEquals(restored.lease, NotificationActionQueue.load(context, id).getString("lease"));
        NotificationActionQueue.discardAccount(context, "bob");
        assertEquals("Retain my draft", NotificationActionQueue.load(context, id).getString("text"));
        NotificationActionQueue.discardAccount(context, "alice");
        assertNull(NotificationActionQueue.load(context, id));
    }

    @Test
    public void lockedRoomRefusesCachedTapAndPush() throws Exception {
        String alias = "whisper_app_lock_v1";
        android.content.SharedPreferences prefs = context.getSharedPreferences(alias, Context.MODE_PRIVATE);
        assertFalse(prefs.contains("lock"));
        JSONObject lock = new JSONObject().put("chats", new JSONObject().put(binding.owner, new JSONObject().put(ROOM, true)));
        try {
            assertTrue(prefs.edit().putString("lock", SessionTokenStore.seal(alias, lock.toString())).commit());
            assertTrue(AppLock.protectedChat(context, binding.owner, ROOM));
            assertFalse(AppLock.protectedChat(context, "bob", ROOM));
            Intent tap = new Intent(ChatAlerts.OPEN).setData(new Uri.Builder().scheme("whisper").authority("notification")
                .appendPath(ChatAlerts.OPEN).appendPath(binding.lease).appendPath(ROOM).appendPath(A).build());
            assertNull(ChatNotificationPlugin.parseTap(context, tap));
            WhisperMessagingService.route(context, payload(A, System.currentTimeMillis(), "hidden"), () -> fail("Locked push"));
            assertNull(alert());
            assertTrue(prefs.edit().putString("lock", "damaged").commit());
            assertTrue(AppLock.protectedChat(context, binding.owner, ROOM));
        } finally { prefs.edit().remove("lock").commit(); }
    }


    @Test
    public void navigationDecodesConversationAndRejectsPreviousSession() throws Exception {
        Intent tap = new Intent(ChatAlerts.OPEN).setData(new Uri.Builder().scheme("whisper").authority("notification")
            .appendPath(ChatAlerts.OPEN).appendPath(binding.lease).appendPath(ROOM).appendPath(A).build());
        assertEquals(ROOM, ChatNotificationPlugin.parseTap(context, tap).getString("room"));
        NotificationSession.set(context, "bob", "new-session", "device", "wn_" + "c".repeat(64), ORIGIN);
        assertNull(ChatNotificationPlugin.parseTap(context, tap));
    }

    private Map<String, String> payload(String id, long time, String body) {
        Map<String, String> data = new HashMap<>();
        data.put("recipientId", "alice");
        data.put("room", ROOM);
        data.put("title", ROOM);
        data.put("kind", "room");
        data.put("messageId", id);
        data.put("timestamp", Long.toString(time));
        data.put("senderName", "Alice");
        data.put("senderAvatar", "fox");
        data.put("preview", "1");
        data.put("body", body);
        return data;
    }

    private Notification alert() {
        for (StatusBarNotification entry : manager.getActiveNotifications()) {
            if (ROOM.equals(entry.getTag())) return entry.getNotification();
        }
        return null;
    }

    private Notification awaitMessages(int count) {
        for (int attempt = 0; attempt < 40; attempt++) {
            Notification result = alert();
            if (count == 0 && result == null) return null;
            if (count > 0 && result != null && result.extras.getParcelableArray(Notification.EXTRA_MESSAGES).length == count) return result;
            SystemClock.sleep(50);
        }
        throw new AssertionError("Android did not publish the expected notification state.");
    }
}
