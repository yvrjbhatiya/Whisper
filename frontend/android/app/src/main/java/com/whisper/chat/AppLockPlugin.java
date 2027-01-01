package com.whisper.chat;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "AppLock")
public class AppLockPlugin extends Plugin {
    @PluginMethod
    public void settings(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            try { call.resolve(((MainActivity) getActivity()).appLock.settings()); }
            catch (Exception error) { call.reject("App lock storage is unavailable."); }
        });
    }

    @PluginMethod
    public void configure(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            try {
                AppLock lock = ((MainActivity) getActivity()).appLock;
                lock.configure(call.getBoolean("secureWindow", false), call.getBoolean("gallery", false));
                call.resolve(lock.settings());
            } catch (IllegalArgumentException | IllegalStateException error) { call.reject(error.getMessage()); }
            catch (Exception error) { call.reject("App lock storage is unavailable."); }
        });
    }
}
