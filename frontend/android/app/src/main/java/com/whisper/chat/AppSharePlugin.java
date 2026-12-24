package com.whisper.chat;

import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.net.Uri;
import androidx.core.content.FileProvider;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;

@CapacitorPlugin(name = "AppShare")
public class AppSharePlugin extends Plugin {
    @PluginMethod
    public void share(PluginCall call) {
        new Thread(() -> {
            try {
                ApplicationInfo info = getContext().getApplicationInfo();
                if (info.splitSourceDirs != null && info.splitSourceDirs.length > 0) {
                    call.reject("This installation uses multiple APK files and cannot be shared as one APK.");
                    return;
                }
                File dir = new File(getContext().getCacheDir(), "shared-apks");
                if (!dir.isDirectory() && !dir.mkdirs()) throw new IllegalStateException("Cannot create share directory");
                File[] old = dir.listFiles();
                if (old != null) for (File file : old) {
                    if (System.currentTimeMillis() - file.lastModified() > 86400000L) file.delete();
                }
                File copy = File.createTempFile("whisper-", ".apk", dir);
                try (FileInputStream input = new FileInputStream(info.sourceDir);
                     FileOutputStream output = new FileOutputStream(copy)) {
                    byte[] buffer = new byte[16384];
                    int count;
                    while ((count = input.read(buffer)) != -1) output.write(buffer, 0, count);
                }
                Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", copy, "Whisper.apk");
                Intent intent = new Intent(Intent.ACTION_SEND);
                intent.setType("application/vnd.android.package-archive");
                intent.putExtra(Intent.EXTRA_STREAM, uri);
                intent.setClipData(android.content.ClipData.newRawUri("Whisper APK", uri));
                intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                getActivity().runOnUiThread(() -> {
                    try {
                        getActivity().startActivity(Intent.createChooser(intent, "Share Whisper"));
                        call.resolve();
                    } catch (Exception error) {
                        call.reject("Could not open sharing", error);
                    }
                });
            } catch (Exception error) {
                call.reject("Could not prepare the APK for sharing", error);
            }
        }).start();
    }
}
