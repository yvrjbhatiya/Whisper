package com.whisper.chat;

import android.app.KeyguardManager;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "MlsVault")
public final class MlsVaultPlugin extends Plugin {
    static boolean allowedScope(String scope, boolean debug) {
        if (scope == null || scope.length() > 512) return false;
        boolean fixture = debug && (scope.startsWith("whisper-matrix-stage-1:mls-directory:") ||
            scope.startsWith("whisper-matrix-stage-1:whisper-mls-probe:"));
        boolean directory = scope.matches("whisper-mls-v1:mls-directory:[a-f0-9]{24}:pending:directory");
        boolean room = scope.matches("whisper-mls-v1:[a-f0-9]{24}(?:[.][a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})?:(mls:[a-f0-9]{24}):[a-f0-9]{24}:pending:\\1");
        return fixture || directory || room;
    }

    private boolean accessible() {
        MainActivity activity = (MainActivity) getActivity();
        return activity != null && activity.appLock.canUseVault() &&
            !activity.getSystemService(KeyguardManager.class).isKeyguardLocked();
    }

    @PluginMethod
    public void ready(PluginCall call) {
        call.resolve(new JSObject().put("available", accessible()));
    }

    @PluginMethod
    public void access(PluginCall call) {
        try {
            String operation = call.getString("operation", "");
            if (!accessible() || !"secret".equals(operation)) throw new IllegalStateException();
            String scope = call.getString("scope", "");
            boolean debug = (getContext().getApplicationInfo().flags & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0;
            if (!allowedScope(scope, debug)) throw new IllegalArgumentException();
            synchronized (MlsVault.class) {
                String value = new MlsVault(getContext(), scope).secret();
                if (!accessible()) throw new IllegalStateException();
                call.resolve(new JSObject().put("value", value));
            }
        } catch (Exception unavailable) {
            call.reject("Unlock this device or recover the private session.");
        }
    }
}
