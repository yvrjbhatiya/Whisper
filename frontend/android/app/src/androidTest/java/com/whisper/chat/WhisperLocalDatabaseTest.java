package com.whisper.chat;

import android.content.Context;
import android.database.sqlite.SQLiteDatabase;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;
import java.util.UUID;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.fail;

@RunWith(AndroidJUnit4.class)
public class WhisperLocalDatabaseTest {
    private static JSONObject row(String id, long order) throws Exception {
        return new JSONObject().put("kind", "pending").put("scope", "room").put("id", id)
            .put("order", order).put("tag", "failed").put("data", new JSONObject().put("id", id));
    }

    @Test
    public void staleSyncCheckpointCannotCommitRows() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        String name = "whisper-sync-test-" + UUID.randomUUID() + ".db";
        JSONArray empty = new JSONArray();
        JSONObject key = new JSONObject().put("kind", "sync").put("scope", "").put("id", "chat");
        JSONObject compare = new JSONObject(key.toString()).put("cursor", JSONObject.NULL);
        JSONObject checkpoint = new JSONObject(key.toString()).put("order", 0).put("tag", "")
            .put("data", new JSONObject().put("cursor", "newer"));
        try {
            try (WhisperLocalDatabase db = new WhisperLocalDatabase(context, name)) {
                db.openAccount("one", "generation");
                db.apply("one", "generation", empty, empty,
                    new JSONArray().put(checkpoint).put(row("first", 0)), compare);
            }
            try (WhisperLocalDatabase reopened = new WhisperLocalDatabase(context, name)) {
                assertNull(reopened.apply("one", "generation", empty, empty, new JSONArray().put(row("stale", 1)), compare));
                JSONArray reads = new JSONArray().put(key).put(new JSONObject().put("kind", "pending"));
                JSONArray values = reopened.apply("one", "generation", reads, empty, empty);
                assertEquals("newer", values.getJSONArray(0).getJSONObject(0).getString("cursor"));
                assertEquals(1, values.getJSONArray(1).length());
                assertEquals("first", values.getJSONArray(1).getJSONObject(0).getString("id"));
            }
        } finally {
            context.deleteDatabase(name);
        }
    }

    @Test
    public void migratesPendingRowsAndRejectsRevokedHandles() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        String name = "local-storage-test-" + UUID.randomUUID() + ".db";
        try {
            try (SQLiteDatabase legacy = context.openOrCreateDatabase(name, Context.MODE_PRIVATE, null)) {
                WhisperLocalDatabase.createVersionOne(legacy);
                legacy.execSQL("INSERT INTO accounts VALUES (?, ?)", new Object[]{"one", "original"});
                legacy.execSQL("INSERT INTO records VALUES (?, ?, ?, ?, ?, ?, ?)",
                    new Object[]{"one", "pending", "room", "saved", 20, "failed", "{\"id\":\"saved\"}"});
                legacy.setVersion(1);
            }
            JSONArray empty = new JSONArray();
            JSONArray read = new JSONArray().put(new JSONObject().put("kind", "pending").put("tag", "failed"));
            try (WhisperLocalDatabase db = new WhisperLocalDatabase(context, name)) {
                assertEquals("original", db.openAccount("one", "unused"));
                assertEquals("other", db.openAccount("two", "other"));
                db.apply("one", "original", empty, empty, new JSONArray().put(row("earlier", 10)));
                assertEquals("earlier", db.apply("one", "original", read, empty, empty).getJSONArray(0).getJSONObject(0).getString("id"));
                assertEquals(2, db.apply("one", "original", read, empty, empty).getJSONArray(0).length());
                assertEquals(0, db.apply("two", "other", read, empty, empty).getJSONArray(0).length());
                db.apply("two", "other", empty, empty, new JSONArray().put(row("another", 10)));
                db.purge("one");
                try {
                    db.apply("one", "original", empty, empty, new JSONArray().put(row("stale", 0)));
                    fail("A revoked account handle wrote to SQLite");
                } catch (IllegalStateException expected) {
                    assertEquals("This local account was signed out.", expected.getMessage());
                }
            }
            try (WhisperLocalDatabase reopened = new WhisperLocalDatabase(context, name)) {
                assertEquals("new", reopened.openAccount("one", "new"));
                assertEquals(0, reopened.apply("one", "new", read, empty, empty).getJSONArray(0).length());
                assertEquals(1, reopened.apply("two", "other", read, empty, empty).getJSONArray(0).length());
            }
        } finally {
            context.deleteDatabase(name);
        }
    }

    @Test
    public void outboxMediaAndLeaseSurviveReopenWithoutCrossAccountWrites() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        String name = "whisper-outbox-test-" + UUID.randomUUID() + ".db";
        JSONArray empty = new JSONArray();
        JSONArray read = new JSONArray().put(new JSONObject().put("kind", "outbox-media").put("scope", "job"));
        try {
            String chunk = new String(new char[131072]).replace('\0', 'A');
            try (WhisperLocalDatabase db = new WhisperLocalDatabase(context, name)) {
                db.openAccount("one", "generation");
                db.openAccount("two", "other");
                JSONObject row = new JSONObject().put("kind", "outbox-media").put("scope", "job").put("id", "0")
                    .put("order", 0).put("tag", "").put("data", new JSONObject().put("base64", chunk));
                db.apply("one", "generation", empty, empty, new JSONArray().put(row));
                assertEquals(true, db.outboxLease("one", "generation", "first", 100, 200));
            }
            try (WhisperLocalDatabase reopened = new WhisperLocalDatabase(context, name)) {
                assertEquals(chunk, reopened.apply("one", "generation", read, empty, empty).getJSONArray(0).getJSONObject(0).getString("base64"));
                assertEquals(0, reopened.apply("two", "other", read, empty, empty).getJSONArray(0).length());
                assertEquals(false, reopened.outboxLease("one", "generation", "second", 101, 201));
                assertEquals(true, reopened.outboxLease("one", "generation", "second", 201, 301));
                reopened.apply("one", "generation", empty, empty,
                    new JSONArray().put(row("cached-message", 0).put("kind", "message")));
                reopened.signOut("one");
                try {
                    reopened.apply("one", "generation", read, empty, empty);
                    fail("A signed-out handle could read the outbox");
                } catch (IllegalStateException expected) {
                    assertEquals("This local account was signed out.", expected.getMessage());
                }
                reopened.openAccount("one", "new");
                assertEquals(chunk, reopened.apply("one", "new", read, empty, empty).getJSONArray(0).getJSONObject(0).getString("base64"));
                JSONArray messages = new JSONArray().put(new JSONObject().put("kind", "message"));
                assertEquals(0, reopened.apply("one", "new", messages, empty, empty).getJSONArray(0).length());
                assertEquals(0, reopened.apply("two", "other", read, empty, empty).getJSONArray(0).length());
                reopened.purge("one");
                reopened.openAccount("one", "deleted");
                assertEquals(0, reopened.apply("one", "deleted", read, empty, empty).getJSONArray(0).length());
            }
        } finally {
            context.deleteDatabase(name);
        }
    }
}
