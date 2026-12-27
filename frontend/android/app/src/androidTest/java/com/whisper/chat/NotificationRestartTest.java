package com.whisper.chat;

import android.content.Context;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;
import static org.junit.Assert.*;
import static org.junit.Assume.assumeTrue;

@RunWith(AndroidJUnit4.class)
public class NotificationRestartTest {
    @Test
    public void queuedReplySurvivesRestart() throws Exception {
        String phase = InstrumentationRegistry.getArguments().getString("restartPhase", "");
        assumeTrue("Run seed and verify in separate processes with Android offline.",
            "seed".equals(phase) || "verify".equals(phase));
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        String origin = "https://127.0.0.1:9";
        if ("seed".equals(phase)) {
            NotificationActionQueue.clear(context);
            NotificationSession.set(context, "alice", "restart-session", "device", "wn_" + "a".repeat(64), origin);
            NotificationSession binding = NotificationSession.load(context);
            NotificationActionQueue.add(context, binding, "reply", "Room", "a".repeat(24),
                System.currentTimeMillis(), "Continue my reply");
            String job = context.getSharedPreferences(NotificationActionQueue.PREFS, Context.MODE_PRIVATE)
                .getAll().keySet().iterator().next();
            NotificationActionQueue.markSent(context, job, NotificationActionQueue.load(context, job));
            return;
        }
        try {
            NotificationSession binding = NotificationSession.load(context);
            assertEquals("restart-session", binding.session);
            String job = context.getSharedPreferences(NotificationActionQueue.PREFS, Context.MODE_PRIVATE)
                .getAll().keySet().iterator().next();
            JSONObject saved = NotificationActionQueue.load(context, job);
            assertEquals(binding.lease, saved.getString("lease"));
            assertEquals("Continue my reply", saved.getString("text"));
            assertTrue(saved.getBoolean("replySent"));
        } finally {
            NotificationActionQueue.clear(context);
            NotificationSession.set(context, "", "", "", "", "");
        }
    }
}
