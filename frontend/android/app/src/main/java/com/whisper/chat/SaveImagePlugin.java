package com.whisper.chat;

import android.app.Activity;
import android.content.Intent;
import android.content.ContentValues;
import android.net.Uri;
import android.provider.MediaStore;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.OutputStream;

@CapacitorPlugin(name = "SaveImage")
public class SaveImagePlugin extends Plugin {
    @PluginMethod
    public void save(PluginCall call) {
        String mime = call.getString("mimeType", "");
        String name = call.getString("name", "image").replaceAll("[\\\\/\\r\\n]", "_");
        String data = call.getString("data", "");
        if (!mime.matches("image/(jpeg|png|webp|gif)|application/pdf|text/plain") || data.isEmpty() || data.length() > 4_500_000) { call.reject("Invalid file."); return; }
        if (android.os.Build.VERSION.SDK_INT >= 29 && mime.startsWith("image/") && AppLock.gallery(getContext())) {
            getBridge().execute(() -> saveToGallery(call, name, mime, data));
            return;
        }
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType(mime);
        intent.putExtra(Intent.EXTRA_TITLE, name);
        startActivityForResult(call, intent, "saved");
    }

    @android.annotation.TargetApi(29)
    private void saveToGallery(PluginCall call, String name, String mime, String data) {
        android.content.ContentResolver resolver = getContext().getContentResolver();
        Uri uri = null;
        try {
            ContentValues values = new ContentValues();
            values.put(MediaStore.Images.Media.DISPLAY_NAME, name);
            values.put(MediaStore.Images.Media.MIME_TYPE, mime);
            values.put(MediaStore.Images.Media.RELATIVE_PATH, "Pictures/Whisper");
            values.put(MediaStore.Images.Media.IS_PENDING, 1);
            uri = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values);
            if (uri == null) throw new IllegalStateException("Gallery is unavailable.");
            try (OutputStream output = resolver.openOutputStream(uri)) {
                if (output == null) throw new IllegalStateException("Gallery is unavailable.");
                output.write(Base64.decode(data, Base64.DEFAULT));
            }
            values.clear();
            values.put(MediaStore.Images.Media.IS_PENDING, 0);
            if (resolver.update(uri, values, null, null) != 1) throw new IllegalStateException("Gallery is unavailable.");
            call.resolve();
        } catch (Exception failure) {
            if (uri != null) {
                try { resolver.delete(uri, null, null); } catch (Exception ignored) {}
            }
            call.reject("Couldn't save the image to the gallery.");
        }
    }

    @ActivityCallback
    private void saved(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent resultData = result.getData();
        Uri uri = resultData == null ? null : resultData.getData();
        if (result.getResultCode() != Activity.RESULT_OK || uri == null) { JSObject response = new JSObject(); response.put("cancelled", true); call.resolve(response); return; }
        getBridge().execute(() -> {
            try (OutputStream output = getContext().getContentResolver().openOutputStream(uri)) {
                if (output == null) throw new IllegalStateException("Unable to open the selected location.");
                output.write(Base64.decode(call.getString("data", ""), Base64.DEFAULT));
                call.resolve();
            } catch (Exception error) { call.reject("Couldn't save the file.", error); }
        });
    }
}
