package com.whisper.chat;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "ChatNotifications")
public class ChatNotificationPlugin extends Plugin {
    @PluginMethod
    public void setSession(PluginCall call) {
        String token = call.getString("token", "");
        try {
            SessionTokenStore.save(getContext(), token);
            call.resolve();
        } catch (Exception error) {
            call.reject("Could not securely store notification session.", error);
        }
    }
}
