package com.whisper.chat;

import android.Manifest;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.os.Build;
import android.os.Bundle;
import android.provider.MediaStore.Files;
import android.provider.MediaStore.Images;
import android.provider.MediaStore.Video;
import android.util.Base64;
import android.util.Size;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.io.ByteArrayOutputStream;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "RecentPhotos", permissions = {
    @Permission(alias = "legacy", strings = {Manifest.permission.READ_EXTERNAL_STORAGE}),
    @Permission(alias = "images", strings = {Manifest.permission.READ_MEDIA_IMAGES}),
    @Permission(alias = "videos", strings = {Manifest.permission.READ_MEDIA_VIDEO}),
    @Permission(alias = "selected", strings = {Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED})
})
public class RecentPhotosPlugin extends Plugin {
    private static final int LIMIT = 48;
    private static final String[] PAGE = {"_id", "mime_type", "_display_name", "_size", "duration", "date_added"};
    private static final String[] ALBUMS = {"_id", "mime_type", "bucket_id", "bucket_display_name"};
    private final ExecutorService queries = Executors.newSingleThreadExecutor();
    private final ExecutorService worker = Executors.newSingleThreadExecutor();

    private boolean granted(String permission) {
        return getContext().checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED;
    }

    private String access() {
        if (Build.VERSION.SDK_INT < 33) return granted(Manifest.permission.READ_EXTERNAL_STORAGE) ? "full" : "none";
        boolean images = granted(Manifest.permission.READ_MEDIA_IMAGES);
        boolean videos = granted(Manifest.permission.READ_MEDIA_VIDEO);
        if (images && videos) return "full";
        if (images || videos) return "selected";
        if (Build.VERSION.SDK_INT >= 34 && granted(Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED)) return "selected";
        return "none";
    }

    @PluginMethod
    public void allow(PluginCall call) {
        if (Build.VERSION.SDK_INT >= 34) {
            requestPermissionForAliases(new String[]{"images", "videos", "selected"}, call, "permissionResult");
        } else if (Build.VERSION.SDK_INT >= 33) {
            requestPermissionForAliases(new String[]{"images", "videos"}, call, "permissionResult");
        } else {
            requestPermissionForAlias("legacy", call, "permissionResult");
        }
    }

    @PermissionCallback
    private void permissionResult(PluginCall call) {
        call.resolve(new JSObject().put("access", access()));
    }

    // Use the same supported formats as Whisper's Gallery input. MediaStore
    // applies the user's full or selected-only grant to both queries.
    private Cursor query(String album, String after, boolean summary) {
        ContentResolver resolver = getContext().getContentResolver();
        String filter = "_size > 0 AND media_type IN (1,3) AND mime_type IN " +
            "('image/jpeg','image/png','image/webp','image/gif','video/mp4','video/webm')";
        ArrayList<String> params = new ArrayList<>();
        if ("videos".equals(album)) {
            filter += " AND media_type = 3";
        } else if (!"recent".equals(album)) {
            if (!album.matches("-?[0-9]+")) throw new IllegalArgumentException();
            filter += " AND bucket_id = ?";
            params.add(album);
        }
        // Many files can share the same timestamp. A new capture between
        // pages must neither shift the page boundary nor repeat a row.
        if (!after.isEmpty()) {
            if (!after.matches("[0-9]+:[0-9]+")) throw new IllegalArgumentException();
            String[] key = after.split(":");
            filter += " AND (date_added < ? OR (date_added = ? AND _id < ?))";
            params.add(key[0]);
            params.add(key[0]);
            params.add(key[1]);
        }
        String order = "date_added DESC, _id DESC";
        String[] columns = summary ? ALBUMS : PAGE;
        String[] values = params.toArray(new String[0]);
        if (Build.VERSION.SDK_INT >= 30 && !summary) {
            Bundle args = new Bundle();
            args.putString(ContentResolver.QUERY_ARG_SQL_SELECTION, filter);
            args.putStringArray(ContentResolver.QUERY_ARG_SQL_SELECTION_ARGS, values);
            args.putString(ContentResolver.QUERY_ARG_SQL_SORT_ORDER, order);
            args.putInt(ContentResolver.QUERY_ARG_LIMIT, LIMIT + 1);
            return resolver.query(Files.getContentUri("external"), columns, args, null);
        }
        return resolver.query(Files.getContentUri("external"), columns, filter, values, order);
    }

    private JSObject item(Cursor cursor) {
        return new JSObject().put("id", cursor.getString(0)).put("type", cursor.getString(1));
    }

    @PluginMethod
    public void list(PluginCall call) {
        queries.execute(() -> {
            String permission = access();
            JSArray photos = new JSArray();
            String next = "";
            if (!permission.equals("none")) {
                try (Cursor cursor = query(call.getString("album", "recent"), call.getString("cursor", ""), false)) {
                    if (cursor == null) throw new IllegalStateException();
                    while (photos.length() < LIMIT && cursor.moveToNext()) {
                        photos.put(item(cursor).put("name", cursor.getString(2)).put("size", cursor.getLong(3))
                            .put("duration", cursor.getLong(4)));
                    }
                    if (photos.length() == LIMIT) {
                        String last = cursor.getLong(5) + ":" + cursor.getString(0);
                        if (cursor.moveToNext()) next = last;
                    }
                } catch (RuntimeException e) {
                    call.reject("Media unavailable");
                    return;
                }
            }
            call.resolve(new JSObject().put("access", permission).put("photos", photos).put("next", next));
        });
    }

    private static class Album {
        final JSObject details;
        int count;
        Album(String id, String name, JSObject cover) {
            details = new JSObject().put("id", id).put("name", name).put("cover", cover);
        }
    }

    @PluginMethod
    public void albums(PluginCall call) {
        queries.execute(() -> {
            JSArray result = new JSArray();
            if (!access().equals("none")) {
                LinkedHashMap<String, Album> folders = new LinkedHashMap<>();
                Album recent = null;
                Album videos = null;
                try (Cursor cursor = query("recent", "", true)) {
                    if (cursor == null) throw new IllegalStateException();
                    while (cursor.moveToNext()) {
                        if (Thread.currentThread().isInterrupted()) return;
                        if (recent == null) recent = new Album("recent", "Recents", item(cursor));
                        recent.count++;
                        if (cursor.getString(1).startsWith("video/")) {
                            if (videos == null) videos = new Album("videos", "Videos", item(cursor));
                            videos.count++;
                        }
                        String id = cursor.getString(2);
                        if (id == null) continue;
                        Album folder = folders.get(id);
                        if (folder == null) {
                            String name = cursor.getString(3);
                            folder = new Album(id, name == null || name.isEmpty() ? "Other" : name, item(cursor));
                            folders.put(id, folder);
                        }
                        folder.count++;
                    }
                } catch (RuntimeException e) {
                    call.reject("Albums unavailable");
                    return;
                }
                if (recent != null) result.put(recent.details.put("count", recent.count));
                if (videos != null) result.put(videos.details.put("count", videos.count));
                for (Album folder : folders.values()) result.put(folder.details.put("count", folder.count));
            }
            call.resolve(new JSObject().put("albums", result));
        });
    }

    @PluginMethod
    @SuppressWarnings("deprecation")
    public void thumbnail(PluginCall call) {
        worker.execute(() -> {
            Bitmap bitmap = null;
            try {
                long id = Long.parseLong(call.getString("id", ""));
                if (id < 0 || access().equals("none")) throw new SecurityException();
                ContentResolver resolver = getContext().getContentResolver();
                boolean video = call.getBoolean("video", false);
                bitmap = Build.VERSION.SDK_INT >= 29
                    ? resolver.loadThumbnail(ContentUris.withAppendedId(video ? Video.Media.EXTERNAL_CONTENT_URI : Images.Media.EXTERNAL_CONTENT_URI, id), new Size(224,224), null)
                    : video ? Video.Thumbnails.getThumbnail(resolver, id, Video.Thumbnails.MICRO_KIND, null)
                    : Images.Thumbnails.getThumbnail(resolver, id, Images.Thumbnails.MICRO_KIND, null);
                ByteArrayOutputStream bytes = new ByteArrayOutputStream();
                if (bitmap == null || !bitmap.compress(Bitmap.CompressFormat.JPEG, 82, bytes)) throw new IllegalStateException();
                call.resolve(new JSObject().put("data", Base64.encodeToString(bytes.toByteArray(), Base64.NO_WRAP)));
            } catch (Exception e) {
                call.reject("Thumbnail unavailable");
            } finally {
                if (bitmap != null) bitmap.recycle();
            }
        });
    }

    @Override
    protected void handleOnDestroy() {
        queries.shutdownNow();
        worker.shutdownNow();
    }
}
