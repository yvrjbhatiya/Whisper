package com.whisper.chat;

import android.content.ClipData;
import android.content.ClipDescription;
import android.content.ClipboardManager;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.os.PersistableBundle;
import android.util.Base64;
import android.webkit.MimeTypeMap;
import androidx.core.content.FileProvider;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;

@CapacitorPlugin(name = "MessageClipboard")
public class MessageClipboardPlugin extends Plugin {
    private static final long COPY_LIFETIME = 10 * 60 * 1000L;

    private File clipboardFolder() {
        return new File(getContext().getCacheDir(), "whisper-clipboard");
    }

    private void expire(File file) {
        long remaining = file.lastModified() + COPY_LIFETIME - System.currentTimeMillis();
        if (remaining <= 0) file.delete();
        else new Handler(Looper.getMainLooper()).postDelayed(file::delete, Math.min(remaining, COPY_LIFETIME));
    }

    @Override
    public void load() {
        // Restore expiry after Android has stopped the app process.
        File[] copies = clipboardFolder().listFiles();
        if (copies != null) for (File file : copies) expire(file);
    }

    private void publish(ClipData clip) {
        PersistableBundle options = new PersistableBundle();
        options.putBoolean(ClipDescription.EXTRA_IS_SENSITIVE, true);
        clip.getDescription().setExtras(options);
        getContext().getSystemService(ClipboardManager.class).setPrimaryClip(clip);
    }

    @PluginMethod
    public void copyText(PluginCall call) {
        try {
            publish(ClipData.newPlainText("Whisper", call.getString("text", "")));
            call.resolve();
        } catch (Exception error) {
            call.reject("Cannot copy text", error);
        }
    }

    @PluginMethod
    public void copyFile(PluginCall call) {
        String data = call.getString("data", "");
        String type = call.getString("mimeType", "");
        if (data.isEmpty() || data.length() > 4_194_304 ||
            !type.matches("image/(png|jpeg|gif|webp)|application/pdf|text/plain|(audio|video)/(webm|mp4|ogg)")) {
            call.reject("Unsupported clipboard file");
            return;
        }
        File file = null;
        try {
            File folder = clipboardFolder();
            if (!folder.isDirectory() && !folder.mkdirs()) throw new IllegalStateException("No cache");
            String name = call.getString("name", "file").replaceAll("[\\\\/\\p{Cntrl}]", "_");
            if (name.isEmpty() || name.equals(".") || name.equals("..")) name = "file";
            // Each copy gets a different URI so an earlier grant cannot read a later file.
            String extension = MimeTypeMap.getSingleton().getExtensionFromMimeType(type);
            file = File.createTempFile("copy-", "." + (extension == null ? "bin" : extension), folder);
            try (FileOutputStream out = new FileOutputStream(file)) {
                out.write(Base64.decode(data, Base64.DEFAULT));
            }
            Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", file, name);
            publish(new ClipData("Whisper", new String[]{ type }, new ClipData.Item(uri)));
            expire(file);
            File[] oldFiles = folder.listFiles();
            if (oldFiles != null) {
                for (File previous : oldFiles) if (!file.equals(previous)) previous.delete();
            }
            call.resolve();
        } catch (Exception error) {
            if (file != null) file.delete();
            call.reject("Cannot copy file", error);
        }
    }
}
