package com.whisper.chat;

import android.os.Build;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowManager;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "ComposerInsets")
public class ComposerInsetsPlugin extends Plugin {
    private Integer previousAdjustment;

    @PluginMethod
    public void configure(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            Window window = getActivity().getWindow();
            JSObject result = new JSObject();
            boolean enabled = Build.VERSION.SDK_INT >= 30 && call.getBoolean("enabled", false);
            int mode = window.getAttributes().softInputMode;
            int mask = WindowManager.LayoutParams.SOFT_INPUT_MASK_ADJUST;
            if (enabled && previousAdjustment == null) {
                previousAdjustment = mode & mask;
                window.setSoftInputMode((mode & ~mask) | WindowManager.LayoutParams.SOFT_INPUT_ADJUST_NOTHING);
                window.getDecorView().requestApplyInsets();
            } else if (!enabled && previousAdjustment != null) {
                window.setSoftInputMode((mode & ~mask) | previousAdjustment);
                previousAdjustment = null;
                window.getDecorView().requestApplyInsets();
            }
            result.put("enabled", enabled);
            WindowInsets root = window.getDecorView().getRootWindowInsets();
            if (Build.VERSION.SDK_INT >= 30 && enabled && root != null) {
                float density = getActivity().getResources().getDisplayMetrics().density;
                int bars = WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout();
                result.put("navigation", Math.round(root.getInsets(bars).bottom / density));
                result.put("keyboard", Math.round(root.getInsets(WindowInsets.Type.ime()).bottom / density));
            }
            call.resolve(result);
        });
    }
}
