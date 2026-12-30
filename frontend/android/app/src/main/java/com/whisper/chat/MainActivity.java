package com.whisper.chat;

import android.os.Build;
import android.os.Bundle;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginLoadException;
import com.getcapacitor.PluginManager;
import com.capacitorjs.plugins.keyboard.KeyboardPlugin;
import java.util.List;
import androidx.activity.OnBackPressedCallback;
import androidx.core.splashscreen.SplashScreen;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    final AppLock appLock = new AppLock(this);

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        SplashScreen.installSplashScreen(this);
        super.onCreate(savedInstanceState);
        appLock.secureWindow();
        WindowThemePlugin.apply(this);

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                dispatchBackToWeb();
            }
        });
    }

    @Override
    protected void load() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            try {
                List<Class<? extends Plugin>> plugins = new PluginManager(getAssets()).loadPluginClasses();
                plugins.replaceAll(plugin -> plugin == KeyboardPlugin.class ? AnimatedKeyboardPlugin.class : plugin);
                bridgeBuilder.setPlugins(plugins);
            } catch (PluginLoadException ignored) {
                // BridgeActivity retains its original plugin list.
            }
        }
        registerPlugin(WindowThemePlugin.class);
        registerPlugin(AppLockPlugin.class);
        if ((getApplicationInfo().flags & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0)
            registerPlugin(MlsVaultPlugin.class);
        registerPlugin(AppUpdatePlugin.class);
        registerPlugin(MicrophonePermissionPlugin.class);
        registerPlugin(SaveImagePlugin.class);
        registerPlugin(MessageClipboardPlugin.class);
        registerPlugin(AppSharePlugin.class);
        registerPlugin(FileOpenPlugin.class);
        registerPlugin(SystemFontScalePlugin.class);
        registerPlugin(ChatNotificationPlugin.class);
        registerPlugin(LocalStoragePlugin.class);
        super.load();
    }

    @Override
    public void onResume() {
        super.onResume();
        appLock.resume();
        if (appLock.canUseVault()) mlsLifecycle(true);
        ChatNotificationPlugin.activityResumed(true);
    }

    @Override
    public void onPause() {
        mlsLifecycle(false);
        appLock.pause();
        ChatNotificationPlugin.activityResumed(false);
        super.onPause();
    }

    void mlsLifecycle(boolean available) {
        if ((getApplicationInfo().flags & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) == 0 ||
                getBridge() == null) return;
        String event = available ? "whisper:mls-resume" : "whisper:mls-pause";
        getBridge().eval("window.dispatchEvent(new Event('" + event + "'))", null);
    }

    private void dispatchBackToWeb() {
        if (getBridge() != null) {
            getBridge().eval(
                "if (window.__whisperHandleBack) { window.__whisperHandleBack(); } " +
                "else if (window.Capacitor && window.Capacitor.triggerEvent) { " +
                "window.Capacitor.triggerEvent('whisper:backbutton', 'window'); }",
                null
            );
        }
    }
}
