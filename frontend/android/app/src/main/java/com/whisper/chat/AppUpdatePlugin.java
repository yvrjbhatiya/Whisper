package com.whisper.chat;

import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Locale;

@CapacitorPlugin(name = "AppUpdater")
public class AppUpdatePlugin extends Plugin {
    private static final int MAX_APK_BYTES = 200 * 1024 * 1024;

    @PluginMethod
    public void getVersion(PluginCall call) {
        try {
            PackageInfo info = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0);
            JSObject result = new JSObject();
            result.put("versionCode", Build.VERSION.SDK_INT >= Build.VERSION_CODES.P ? info.getLongVersionCode() : info.versionCode);
            result.put("versionName", info.versionName);
            call.resolve(result);
        } catch (PackageManager.NameNotFoundException error) {
            call.reject("Couldn't read the installed app version.", error);
        }
    }

    @PluginMethod
    public void downloadAndInstall(PluginCall call) {
        String url = call.getString("url", "");
        String expectedHash = call.getString("sha256", "").toLowerCase(Locale.US);
        if (!url.startsWith("https://") || !expectedHash.matches("[a-f0-9]{64}")) {
            call.reject("The update information is invalid.");
            return;
        }

        getBridge().execute(() -> {
            File apk = new File(getContext().getExternalFilesDir(android.os.Environment.DIRECTORY_DOWNLOADS), "whisper-update.apk");
            try {
                HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
                connection.setConnectTimeout(20_000);
                connection.setReadTimeout(60_000);
                connection.setInstanceFollowRedirects(true);
                connection.connect();
                int length = connection.getContentLength();
                if (connection.getResponseCode() != HttpURLConnection.HTTP_OK || length > MAX_APK_BYTES) {
                    throw new IllegalStateException("The update download is unavailable.");
                }

                MessageDigest digest = MessageDigest.getInstance("SHA-256");
                byte[] buffer = new byte[16 * 1024];
                long downloaded = 0;
                try (InputStream input = connection.getInputStream(); FileOutputStream output = new FileOutputStream(apk)) {
                    int count;
                    while ((count = input.read(buffer)) != -1) {
                        downloaded += count;
                        if (downloaded > MAX_APK_BYTES) throw new IllegalStateException("The update is too large.");
                        output.write(buffer, 0, count);
                        digest.update(buffer, 0, count);
                        JSObject progress = new JSObject();
                        progress.put("downloaded", downloaded);
                        progress.put("total", length);
                        notifyListeners("downloadProgress", progress);
                    }
                } finally {
                    connection.disconnect();
                }

                if (!hex(digest.digest()).equals(expectedHash)) {
                    apk.delete();
                    throw new SecurityException("The downloaded update could not be verified.");
                }

                getActivity().runOnUiThread(() -> openInstaller(apk, call));
            } catch (Exception error) {
                apk.delete();
                call.reject(error.getMessage() == null ? "Couldn't download the update." : error.getMessage(), error);
            }
        });
    }

    private void openInstaller(File apk, PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !getContext().getPackageManager().canRequestPackageInstalls()) {
            Intent settings = new Intent(android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getContext().getPackageName()));
            getActivity().startActivity(settings);
            JSObject result = new JSObject();
            result.put("needsInstallPermission", true);
            call.resolve(result);
            return;
        }

        Uri apkUri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", apk);
        Intent install = new Intent(Intent.ACTION_VIEW)
            .setDataAndType(apkUri, "application/vnd.android.package-archive")
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getActivity().startActivity(install);
        call.resolve();
    }

    private static String hex(byte[] bytes) {
        StringBuilder value = new StringBuilder(bytes.length * 2);
        for (byte item : bytes) value.append(String.format(Locale.US, "%02x", item));
        return value.toString();
    }
}
