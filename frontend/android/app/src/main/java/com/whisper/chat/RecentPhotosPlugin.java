package com.whisper.chat;

import android.Manifest;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.os.Build;
import android.os.Bundle;
import android.provider.MediaStore.Images;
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
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "RecentPhotos", permissions = {
    @Permission(alias = "legacy", strings = {Manifest.permission.READ_EXTERNAL_STORAGE}),
    @Permission(alias = "images", strings = {Manifest.permission.READ_MEDIA_IMAGES}),
    @Permission(alias = "selected", strings = {Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED})
})
public class RecentPhotosPlugin extends Plugin {
    private static final int LIMIT = 24;
    private static final String[] TYPES = {"image/jpeg", "image/png", "image/webp", "image/gif"};
    private final ExecutorService worker = Executors.newSingleThreadExecutor();

    private boolean granted(String permission) {
        return getContext().checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED;
    }

    private String access() {
        if (Build.VERSION.SDK_INT < 33) return granted(Manifest.permission.READ_EXTERNAL_STORAGE) ? "full" : "none";
        if (granted(Manifest.permission.READ_MEDIA_IMAGES)) return "full";
        if (Build.VERSION.SDK_INT >= 34 && granted(Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED)) return "selected";
        return "none";
    }

    @PluginMethod
    public void allow(PluginCall call) {
        if (Build.VERSION.SDK_INT >= 34) {
            requestPermissionForAliases(new String[]{"images", "selected"}, call, "permissionResult");
        } else {
            requestPermissionForAlias(Build.VERSION.SDK_INT >= 33 ? "images" : "legacy", call, "permissionResult");
        }
    }

    @PermissionCallback
    private void permissionResult(PluginCall call) {
        call.resolve(new JSObject().put("access", access()));
    }

    private Cursor query(ContentResolver resolver) {
        String[] projection = {Images.Media._ID, Images.Media.DISPLAY_NAME, Images.Media.MIME_TYPE, Images.Media.SIZE};
        String filter = Images.Media.SIZE + " > 0 AND " + Images.Media.MIME_TYPE + " IN (?,?,?,?)";
        String order = Images.Media.DATE_ADDED + " DESC, " + Images.Media._ID + " DESC";
        if (Build.VERSION.SDK_INT >= 30) {
            Bundle args = new Bundle();
            args.putString(ContentResolver.QUERY_ARG_SQL_SELECTION, filter);
            args.putStringArray(ContentResolver.QUERY_ARG_SQL_SELECTION_ARGS, TYPES);
            args.putString(ContentResolver.QUERY_ARG_SQL_SORT_ORDER, order);
            args.putInt(ContentResolver.QUERY_ARG_LIMIT, LIMIT);
            return resolver.query(Images.Media.EXTERNAL_CONTENT_URI, projection, args, null);
        }
        return resolver.query(Images.Media.EXTERNAL_CONTENT_URI, projection, filter, TYPES, order);
    }

    @PluginMethod
    public void list(PluginCall call) {
        worker.execute(() -> {
            String permission = access();
            JSArray photos = new JSArray();
            if (!permission.equals("none")) {
                try (Cursor cursor = query(getContext().getContentResolver())) {
                    if (cursor == null) throw new IllegalStateException();
                    while (photos.length() < LIMIT && cursor.moveToNext()) {
                        JSObject photo = new JSObject();
                        photo.put("id", cursor.getString(0));
                        photo.put("name", cursor.getString(1));
                        photo.put("type", cursor.getString(2));
                        photo.put("size", cursor.getLong(3));
                        photos.put(photo);
                    }
                } catch (RuntimeException e) {
                    call.reject("Photos unavailable");
                    return;
                }
            }
            call.resolve(new JSObject().put("access", permission).put("photos", photos));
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
                bitmap = Build.VERSION.SDK_INT >= 29
                    ? resolver.loadThumbnail(ContentUris.withAppendedId(Images.Media.EXTERNAL_CONTENT_URI, id), new Size(224,224), null)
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
        worker.shutdownNow();
    }
}
