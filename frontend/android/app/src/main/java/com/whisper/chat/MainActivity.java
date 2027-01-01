package com.whisper.chat;

import android.os.Bundle;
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
        registerPlugin(WindowThemePlugin.class);
        registerPlugin(ComposerInsetsPlugin.class);
        registerPlugin(AppLockPlugin.class);
        registerPlugin(MlsVaultPlugin.class);
        registerPlugin(AppUpdatePlugin.class);
        registerPlugin(MicrophonePermissionPlugin.class);
        registerPlugin(SaveImagePlugin.class);
        registerPlugin(RecentPhotosPlugin.class);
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
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus && appLock.canUseVault()) mlsLifecycle(true);
    }

    @Override
    public void onPause() {
        mlsLifecycle(false);
        appLock.pause();
        ChatNotificationPlugin.activityResumed(false);
        super.onPause();
    }

    void mlsLifecycle(boolean available) {
        if (getBridge() == null) return;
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
