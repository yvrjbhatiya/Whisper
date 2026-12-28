package com.whisper.chat;

import android.content.res.Configuration;
import android.graphics.drawable.ColorDrawable;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "WindowTheme")
public class WindowThemePlugin extends Plugin {
    static void apply(MainActivity activity) {
        String mode = activity.getPreferences(0).getString("themeMode", "system");
        boolean night = (activity.getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK)
            == Configuration.UI_MODE_NIGHT_YES;
        int color = ("dark".equals(mode) || ("system".equals(mode) && night)) ? 0xff141414 : 0xfff5f7fd;
        activity.getWindow().setBackgroundDrawable(new ColorDrawable(color));
        if (activity.getBridge() != null) activity.getBridge().getWebView().setBackgroundColor(color);
    }

    @PluginMethod
    public void setMode(PluginCall call) {
        MainActivity activity = (MainActivity) getActivity();
        String mode = call.getString("mode", "system");
        activity.runOnUiThread(() -> {
            activity.getPreferences(0).edit().putString("themeMode", mode).apply();
            apply(activity);
            call.resolve();
        });
    }
}
