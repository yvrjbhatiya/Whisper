package com.whisper.chat;

import android.content.Intent;
import android.net.Uri;
import android.util.Base64;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.pdf.PdfRenderer;
import android.os.ParcelFileDescriptor;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.ByteArrayOutputStream;

@CapacitorPlugin(name = "FileOpen")
public class FileOpenPlugin extends Plugin {
    @PluginMethod
    public void thumbnail(PluginCall call) {
        String data = call.getString("data", "");
        if (data.isEmpty() || data.length() > 4500000) { call.reject("Invalid PDF."); return; }
        getBridge().execute(() -> {
            File file = null;
            try {
                file = File.createTempFile("pdf-preview-", ".pdf", getContext().getCacheDir());
                try (FileOutputStream out = new FileOutputStream(file)) { out.write(Base64.decode(data, Base64.DEFAULT)); }
                try (ParcelFileDescriptor descriptor = ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY);
                     PdfRenderer renderer = new PdfRenderer(descriptor)) {
                    if (renderer.getPageCount() < 1) throw new IllegalStateException("Empty PDF");
                    try (PdfRenderer.Page page = renderer.openPage(0); ByteArrayOutputStream bytes = new ByteArrayOutputStream()) {
                        int width = 480;
                        int height = Math.max(1, Math.min(1000, Math.round((float) page.getHeight() * width / page.getWidth())));
                        Bitmap bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888);
                        bitmap.eraseColor(Color.WHITE);
                        page.render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY);
                        bitmap.compress(Bitmap.CompressFormat.JPEG, 75, bytes);
                        bitmap.recycle();
                        JSObject result = new JSObject();
                        result.put("data", Base64.encodeToString(bytes.toByteArray(), Base64.NO_WRAP));
                        result.put("pages", renderer.getPageCount());
                        call.resolve(result);
                    }
                }
            } catch (Exception error) { call.reject("Couldn't preview PDF.", error); }
            finally { if (file != null) file.delete(); }
        });
    }

    @PluginMethod
    public void open(PluginCall call) {
        String mime = call.getString("mimeType", "");
        String data = call.getString("data", "");
        if (!mime.matches("application/pdf|text/plain") || data.isEmpty() || data.length() > 4500000) {
            call.reject("This file type cannot be opened.");
            return;
        }
        getBridge().execute(() -> {
            File file = null;
            try {
                File dir = new File(getContext().getCacheDir(), "opened-files");
                if (!dir.isDirectory() && !dir.mkdirs()) throw new IllegalStateException("No cache");
                File[] old = dir.listFiles();
                if (old != null) for (File item : old) if (System.currentTimeMillis() - item.lastModified() > 86400000L) item.delete();
                file = File.createTempFile("whisper-", mime.equals("application/pdf") ? ".pdf" : ".txt", dir);
                try (FileOutputStream out = new FileOutputStream(file)) { out.write(Base64.decode(data, Base64.DEFAULT)); }
                String name = call.getString("name", "Whisper file").replaceAll("[\\\\/\\p{Cntrl}]", "_");
                Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", file, name);
                Intent intent = new Intent(Intent.ACTION_VIEW);
                intent.setDataAndType(uri, mime);
                intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                getActivity().startActivity(Intent.createChooser(intent, "Open file"));
                call.resolve();
            } catch (Exception error) {
                if (file != null) file.delete();
                call.reject("Couldn't open the file. Install an app that can open this file type.", error);
            }
        });
    }
}
