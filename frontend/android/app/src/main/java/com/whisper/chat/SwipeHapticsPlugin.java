package com.whisper.chat;

import android.view.HapticFeedbackConstants;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "SwipeHaptics")
public class SwipeHapticsPlugin extends Plugin {
    @PluginMethod
    public void reply(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            try {
                getBridge().getWebView().performHapticFeedback(HapticFeedbackConstants.KEYBOARD_TAP);
                call.resolve();
            } catch (Exception error) {
                call.reject("Haptic feedback is unavailable.", error);
            }
        });
    }
}
