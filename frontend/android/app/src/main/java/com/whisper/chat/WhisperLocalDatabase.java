package com.whisper.chat;

import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import java.util.ArrayList;
import java.util.LinkedHashSet;

final class WhisperLocalDatabase extends SQLiteOpenHelper {
    static final String NAME = "whisper-local.db";
    private static final int VERSION = 2;

    WhisperLocalDatabase(Context context) {
        this(context, NAME);
    }

    WhisperLocalDatabase(Context context, String name) {
        super(context, name, null, VERSION);
        setWriteAheadLoggingEnabled(true);
    }

    @Override
    public void onConfigure(SQLiteDatabase db) {
        db.setForeignKeyConstraintsEnabled(true);
    }

    @Override
    public void onCreate(SQLiteDatabase db) {
        createVersionOne(db);
        onUpgrade(db, 1, VERSION);
    }

    static void createVersionOne(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE accounts (account TEXT PRIMARY KEY NOT NULL, generation TEXT NOT NULL)");
        db.execSQL("CREATE TABLE records (account TEXT NOT NULL REFERENCES accounts(account) ON DELETE CASCADE, " +
            "kind TEXT NOT NULL, scope TEXT NOT NULL, id TEXT NOT NULL, sort_order INTEGER NOT NULL, " +
            "tag TEXT NOT NULL, payload TEXT NOT NULL, PRIMARY KEY (account, kind, scope, id))");
        db.execSQL("CREATE INDEX timeline ON records (account, kind, scope, sort_order, id)");
    }

    @Override
    public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) {
        if (oldVersion < 2 && newVersion >= 2) {
            db.execSQL("CREATE INDEX record_tag ON records (account, kind, tag, sort_order, scope, id)");
        }
    }

    String openAccount(String account, String proposed) {
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            String generation = generation(db, account);
            if (generation == null || generation.isEmpty()) {
                ContentValues values = new ContentValues();
                values.put("account", account);
                values.put("generation", proposed);
                if (generation == null) db.insertOrThrow("accounts", null, values);
                else db.update("accounts", values, "account = ?", new String[]{account});
                generation = proposed;
            }
            db.setTransactionSuccessful();
            return generation;
        } finally {
            db.endTransaction();
        }
    }

    void purge(String account) {
        getWritableDatabase().delete("accounts", "account = ?", new String[]{account});
    }

    void signOut(String account) {
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            ContentValues values = new ContentValues();
            values.put("generation", "");
            db.update("accounts", values, "account = ?", new String[]{account});
            db.delete("records", "account = ? AND kind NOT IN ('outbox','outbox-media','outbox-sequence','pending')",
                new String[]{account});
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
    }

    JSONArray apply(String account, String expected, JSONArray reads, JSONArray deletes, JSONArray puts) throws JSONException {
        return apply(account, expected, reads, deletes, puts, null);
    }

    JSONArray apply(String account, String expected, JSONArray reads, JSONArray deletes, JSONArray puts, JSONObject compare) throws JSONException {
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransactionNonExclusive();
        try {
            if (!expected.equals(generation(db, account))) throw new IllegalStateException("This local account was signed out.");
            if (compare != null) {
                JSONObject current = read(db, account, compare).optJSONObject(0);
                String cursor = current == null || current.isNull("cursor") ? null : current.getString("cursor");
                String previous = compare.isNull("cursor") ? null : compare.getString("cursor");
                if (!java.util.Objects.equals(cursor, previous)) return null;
            }
            for (int i = 0; i < deletes.length(); i++) {
                JSONObject filter = deletes.getJSONObject(i);
                ArrayList<String> args = new ArrayList<>();
                db.delete("records", selection(account, filter, args), args.toArray(new String[0]));
            }
            for (int i = 0; i < puts.length(); i++) put(db, account, puts.getJSONObject(i));
            JSONArray values = new JSONArray();
            for (int i = 0; i < reads.length(); i++) values.put(read(db, account, reads.getJSONObject(i)));
            db.setTransactionSuccessful();
            return values;
        } finally {
            db.endTransaction();
        }
    }

    private static String generation(SQLiteDatabase db, String account) {
        try (Cursor cursor = db.query("accounts", new String[]{"generation"}, "account = ?", new String[]{account}, null, null, null)) {
            return cursor.moveToFirst() ? cursor.getString(0) : null;
        }
    }

    private static String selection(String account, JSONObject filter, ArrayList<String> args) throws JSONException {
        args.add(account);
        args.add(filter.getString("kind"));
        StringBuilder where = new StringBuilder("account = ? AND kind = ?");
        for (String field : new String[]{"scope", "id", "tag"}) {
            if (filter.has(field)) {
                where.append(" AND ").append(field).append(" = ?");
                args.add(filter.getString(field));
            }
        }
        return where.toString();
    }

    private static void put(SQLiteDatabase db, String account, JSONObject row) throws JSONException {
        ContentValues values = new ContentValues();
        values.put("account", account);
        values.put("kind", row.getString("kind"));
        values.put("scope", row.getString("scope"));
        values.put("id", row.getString("id"));
        values.put("sort_order", row.getLong("order"));
        values.put("tag", row.getString("tag"));
        JSONObject payload = row.getJSONObject("data");
        boolean preserve = row.optBoolean("preserve");
        boolean existing = row.optBoolean("existing");
        boolean mergeMessage = row.optBoolean("mergeMessage");
        if (preserve || existing || mergeMessage) {
            String[] keys = {account, row.getString("kind"), row.getString("scope"), row.getString("id")};
            try (Cursor stored = db.query("records", new String[]{"payload"},
                "account = ? AND kind = ? AND scope = ? AND id = ?", keys, null, null, null)) {
                boolean found = stored.moveToFirst();
                if ((preserve && found) || (existing && !found)) return;
                if (mergeMessage && found) payload = mergeMessage(new JSONObject(stored.getString(0)), payload);
            }
        }
        if (row.optBoolean("queueOrder")) {
            long sequence = nextOutboxSequence(db, account, row.getLong("order"));
            values.put("sort_order", sequence);
            payload.put("sequence", sequence);
        }
        values.put("payload", payload.toString());
        if (db.insertWithOnConflict("records", null, values, SQLiteDatabase.CONFLICT_REPLACE) < 0)
            throw new IllegalStateException("Could not write local record.");
    }

    private static long nextOutboxSequence(SQLiteDatabase db, String account, long proposed) throws JSONException {
        long previous = 0;
        try (Cursor cursor = db.query("records", new String[]{"payload"},
            "account = ? AND kind = 'outbox-sequence' AND scope = '' AND id = 'tail'",
            new String[]{account}, null, null, null)) {
            if (cursor.moveToFirst()) previous = new JSONObject(cursor.getString(0)).getLong("value");
        }
        long sequence = Math.max(previous + 1, proposed);
        put(db, account, new JSONObject().put("kind", "outbox-sequence").put("scope", "")
            .put("id", "tail").put("order", 0).put("tag", "").put("data", new JSONObject().put("value", sequence)));
        return sequence;
    }

    private static JSONObject mergeMessage(JSONObject current, JSONObject incoming) throws JSONException {
        JSONObject latest = (current.optBoolean("deleted") && !incoming.optBoolean("deleted")) ||
            current.optInt("__v") > incoming.optInt("__v") ? current : incoming;
        for (String field : new String[]{"readBy", "deliveredTo"}) {
            LinkedHashSet<String> recipients = new LinkedHashSet<>();
            for (JSONObject message : new JSONObject[]{current, incoming}) {
                JSONArray values = message.optJSONArray(field);
                if (values == null) continue;
                for (int i = 0; i < values.length(); i++) recipients.add(values.getString(i));
            }
            latest.put(field, new JSONArray(recipients));
        }
        return latest;
    }

    boolean outboxLease(String account, String expected, String owner, long now, long until) throws JSONException {
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransactionNonExclusive();
        try {
            if (!expected.equals(generation(db, account))) throw new IllegalStateException("This local account was signed out.");
            String where = "account = ? AND kind = 'outbox-lease' AND scope = '' AND id = 'drain'";
            String[] args = {account};
            JSONObject previous = null;
            try (Cursor cursor = db.query("records", new String[]{"payload"}, where, args, null, null, null)) {
                if (cursor.moveToFirst()) previous = new JSONObject(cursor.getString(0));
            }
            boolean owned = previous != null && owner.equals(previous.getString("owner"));
            boolean acquired = until > 0 && (previous == null || owned || previous.getLong("until") <= now);
            if (acquired) put(db, account, new JSONObject().put("kind", "outbox-lease").put("scope", "")
                .put("id", "drain").put("order", 0).put("tag", "").put("data", new JSONObject().put("owner", owner).put("until", until)));
            else if (until == 0 && owned) db.delete("records", where, args);
            db.setTransactionSuccessful();
            return acquired;
        } finally {
            db.endTransaction();
        }
    }

    private static JSONArray read(SQLiteDatabase db, String account, JSONObject filter) throws JSONException {
        ArrayList<String> args = new ArrayList<>();
        String where = selection(account, filter, args);
        if (filter.has("before")) {
            JSONArray before = filter.getJSONArray("before");
            where += " AND (sort_order < ? OR (sort_order = ? AND id < ?))";
            args.add(Long.toString(before.getLong(0)));
            args.add(Long.toString(before.getLong(0)));
            args.add(before.getString(1));
        }
        String order = filter.has("tag") ? "sort_order, scope, id" : filter.has("scope") ? "sort_order, id" : "scope, id";
        if (filter.optBoolean("newest")) order = order.replace(", ", " DESC, ") + " DESC";
        int limit = filter.optInt("limit");
        JSONArray values = new JSONArray();
        try (Cursor cursor = db.query("records", new String[]{"payload"}, where, args.toArray(new String[0]),
            null, null, order, limit > 0 ? Integer.toString(limit) : null)) {
            while (cursor.moveToNext()) values.put(new JSONObject(cursor.getString(0)));
        }
        return values;
    }
}
