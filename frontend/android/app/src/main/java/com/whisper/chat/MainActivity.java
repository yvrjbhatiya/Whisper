package com.whisper.chat;

import android.os.Bundle;
import androidx.activity.OnBackPressedCallback;
import androidx.core.splashscreen.SplashScreen;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        SplashScreen.installSplashScreen(this);
        registerPlugin(WindowThemePlugin.class);
        registerPlugin(AppUpdatePlugin.class);
        registerPlugin(MicrophonePermissionPlugin.class);
        registerPlugin(SaveImagePlugin.class);
        registerPlugin(MessageClipboardPlugin.class);
        registerPlugin(AppSharePlugin.class);
        registerPlugin(FileOpenPlugin.class);
        registerPlugin(SystemFontScalePlugin.class);
        registerPlugin(ChatNotificationPlugin.class);
        registerPlugin(LocalStoragePlugin.class);
        super.onCreate(savedInstanceState);
        WindowThemePlugin.apply(this);

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                dispatchBackToWeb();
            }
        });
    }

    @Override
    public void onResume() {
        super.onResume();
        ChatNotificationPlugin.activityResumed(true);
    }

    @Override
    public void onPause() {
        ChatNotificationPlugin.activityResumed(false);
        super.onPause();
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
