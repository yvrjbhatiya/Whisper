package com.whisper.chat;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "AppLock")
public class AppLockPlugin extends Plugin {
    @PluginMethod
    public void chats(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            try { ((MainActivity) getActivity()).appLock.chats(call); }
            catch (IllegalStateException error) { call.reject(error.getMessage()); }
            catch (Exception error) { call.reject("Chat lock storage unavailable."); }
        });
    }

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
                lock.configure(call.getString("current", ""), call.getString("pin", ""),
                    call.getBoolean("disable", false), call.getInt("minutes", 0),
                    call.getBoolean("biometrics", false), call.getBoolean("secureWindow", false), call.getBoolean("gallery", false));
                call.resolve(lock.settings());
            } catch (IllegalArgumentException | IllegalStateException error) { call.reject(error.getMessage()); }
            catch (Exception error) { call.reject("App lock storage is unavailable."); }
        });
    }
}
