package com.whisper.chat;

import android.content.Intent;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "AppShare")
public class AppSharePlugin extends Plugin {
    @PluginMethod
    public void share(PluginCall call) {
        String url = call.getString("url", "");
        if (!url.startsWith("https://") || url.length() > 2048) {
            call.reject("Invalid share link");
            return;
        }
        try {
            Intent intent = new Intent(Intent.ACTION_SEND);
            intent.setType("text/plain");
            intent.putExtra(Intent.EXTRA_TEXT, "Try Whisper: " + url);
            getActivity().startActivity(Intent.createChooser(intent, "Share Whisper"));
            call.resolve();
        } catch (Exception error) {
            call.reject("Could not open sharing", error);
        }
    }
}
