package com.whisper.chat;

import android.os.Bundle;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.os.Build;
import androidx.activity.OnBackPressedCallback;
import androidx.core.splashscreen.SplashScreen;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // Enables the branded Android 12+ splash and its backward-compatible
        // handoff on older Android versions before the WebView is created.
        SplashScreen.installSplashScreen(this);
        registerPlugin(AppUpdatePlugin.class);
        registerPlugin(WhisperPushPlugin.class);
        super.onCreate(savedInstanceState);
        createMessageNotificationChannel();

        // OnBackPressedDispatcher handles both the button and gesture Back on
        // modern Android. The old Activity.onBackPressed() override is skipped
        // by predictive Back gestures on newer devices.
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                dispatchBackToWeb();
            }
        });
    }

    private void createMessageNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                "messages", "Chat messages", NotificationManager.IMPORTANCE_HIGH
            );
            channel.setDescription("New Whisper chat messages");
            getSystemService(NotificationManager.class).createNotificationChannel(channel);
        }
    }

    private void dispatchBackToWeb() {
        // Keep Back navigation inside the app. The web layer decides what to
        // close (a modal, drawer, open chat, or detail screen) instead of
        // Android immediately finishing the activity.
        if (getBridge() != null) {
            // Call Whisper's registered navigation function directly. The DOM
            // event is a fallback while the WebView is still starting.
            getBridge().eval(
                "if (window.__whisperHandleBack) { window.__whisperHandleBack(); } " +
                "else if (window.Capacitor && window.Capacitor.triggerEvent) { " +
                "window.Capacitor.triggerEvent('whisper:backbutton', 'window'); }",
                null
            );
        }
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        // Fallback for Android versions/navigation modes that still invoke the
        // legacy Activity callback instead of the dispatcher.
        dispatchBackToWeb();
    }
}
