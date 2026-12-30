package com.whisper.chat;

import android.app.AlertDialog;
import android.content.Context;
import android.content.SharedPreferences;
import android.hardware.biometrics.BiometricPrompt;
import android.os.Build;
import android.os.CancellationSignal;
import android.os.SystemClock;
import android.text.InputType;
import android.view.View;
import android.view.WindowManager;
import android.widget.EditText;
import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;
import java.security.MessageDigest;
import org.json.JSONObject;

final class AppLock {
    private static final String ALIAS = "whisper_app_lock_v1";
    private final MainActivity activity;
    private AlertDialog prompt;
    private long pausedAt = -1;
    private volatile boolean unlocked;
    private volatile boolean foreground;
    private CancellationSignal biometric;
    private PluginCall chatRequest;
    private boolean viewingProtectedChats;

    AppLock(MainActivity activity) { this.activity = activity; }

    boolean canUseVault() { return foreground && (!enabled(activity) || unlocked); }

    private static SharedPreferences store(Context context) {
        return context.getSharedPreferences(ALIAS, Context.MODE_PRIVATE);
    }

    static boolean enabled(Context context) { return store(context).contains("lock"); }
    static boolean gallery(Context context) { return Build.VERSION.SDK_INT >= 29 && store(context).getBoolean("gallery", false); }

    private JSONObject read() throws Exception {
        return new JSONObject(SessionTokenStore.unseal(ALIAS, store(activity).getString("lock", "")));
    }

    private void save(JSONObject state) throws Exception {
        if (!store(activity).edit().putString("lock", SessionTokenStore.seal(ALIAS, state.toString())).commit()) {
            throw new IllegalStateException("App lock storage is unavailable.");
        }
    }

    static boolean protectedChat(Context context, String owner, String room) {
        if (!enabled(context)) return false;
        try {
            JSONObject state = new JSONObject(SessionTokenStore.unseal(ALIAS, store(context).getString("lock", "")));
            JSONObject accounts = state.optJSONObject("chats");
            JSONObject rooms = accounts == null ? null : accounts.optJSONObject(owner);
            return rooms != null && rooms.has(room);
        } catch (Exception unavailable) { return true; }
    }

    void chats(PluginCall call) throws Exception {
        String action = call.getString("action", "list");
        if ("close".equals(action)) {
            viewingProtectedChats = false;
            call.resolve();
            return;
        }
        if (!"list".equals(action)) {
            if (!enabled(activity)) throw new IllegalStateException("Set an app PIN first.");
            if (!foreground || !unlocked || prompt != null || chatRequest != null)
                throw new IllegalStateException("Unlock Whisper first.");
            chatRequest = call;
            unlocked = false;
            resume();
            return;
        }
        completeChatRequest(call);
    }

    private void completeChatRequest(PluginCall call) throws Exception {
        String owner = call.getString("owner", "");
        String room = call.getString("room", "");
        String action = call.getString("action", "list");
        if (!owner.matches("[a-fA-F0-9]{24}")) throw new IllegalArgumentException("Invalid account.");
        JSONObject state = enabled(activity) ? read() : new JSONObject();
        JSONObject accounts = state.optJSONObject("chats");
        if (accounts == null) accounts = new JSONObject();
        JSONObject rooms = accounts.optJSONObject(owner);
        if (rooms == null) rooms = new JSONObject();
        if ("lock".equals(action) || "remove".equals(action)) {
            if (!enabled(activity) || !foreground || !unlocked || room.isEmpty() || room.length() > 200)
                throw new IllegalStateException("Cannot change chat lock.");
            if ("lock".equals(action)) rooms.put(room, true);
            else rooms.remove(room);
            if (rooms.length() == 0) accounts.remove(owner);
            else accounts.put(owner, rooms);
            save(state.put("chats", accounts));
            ChatAlerts.forget(activity, room);
        } else if ("open".equals(action)) {
            if (!foreground || !unlocked || !enabled(activity)) throw new IllegalStateException("Authentication required.");
            viewingProtectedChats = true;
        }
        call.resolve(new JSObject().put("rooms", rooms.names() == null ? new org.json.JSONArray() : rooms.names()));
    }

    private boolean verify(String pin) throws Exception {
        JSONObject state = read();
        int failures = state.optInt("failures");
        long now = System.currentTimeMillis();
        long deadline = state.optLong("retryAfter");
        if (deadline > now) throw new IllegalStateException("Too many attempts. Try again in " + ((deadline - now + 999) / 1000) + " seconds.");
        byte[] candidate = android.util.Base64.decode(pinVerifier(pin), android.util.Base64.NO_WRAP);
        byte[] expected = android.util.Base64.decode(state.getString("verifier"), android.util.Base64.NO_WRAP);
        boolean valid = MessageDigest.isEqual(expected, candidate);
        if (valid) save(state.put("failures", 0).put("retryAfter", 0));
        else {
            failures = Math.min(failures + 1, 12);
            long delay = failures < 5 ? 0 : Math.min(300_000, 5000L << (failures - 5));
            save(state.put("failures", failures).put("retryAfter", now + delay));
        }
        return valid;
    }

    private String pinVerifier(String pin) throws Exception {
        return SessionTokenStore.localPinVerifier(ALIAS, pin);
    }

    JSObject settings() throws Exception {
        boolean enabled = enabled(activity);
        JSONObject state = enabled ? read() : new JSONObject();
        return new JSObject().put("enabled", enabled).put("minutes", state.optInt("minutes"))
            .put("biometrics", state.optBoolean("biometrics")).put("biometricSupported", Build.VERSION.SDK_INT >= 30)
            .put("secureWindow", store(activity).getBoolean("secureWindow", false))
            .put("gallery", gallery(activity)).put("gallerySupported", Build.VERSION.SDK_INT >= 29);
    }

    void configure(String existing, String pin, boolean disable, int minutes, boolean biometrics, boolean secure, boolean gallery) throws Exception {
        boolean previouslyEnabled = enabled(activity);
        if (!foreground || (previouslyEnabled && (!unlocked || !verify(existing)))) {
            throw new IllegalArgumentException("Current PIN is incorrect or app lock is active.");
        }
        if (!disable && minutes != 0 && minutes != 1 && minutes != 5 && minutes != 15 && minutes != 30) throw new IllegalArgumentException("Choose a valid lock delay.");
        if (!disable) {
            String next = previouslyEnabled && pin.isEmpty() ? existing : pin;
            if (!next.matches("[0-9]{6,12}")) throw new IllegalArgumentException("Use 6 to 12 digits.");
            JSONObject state = previouslyEnabled ? read() : new JSONObject();
            save(state.put("verifier", pinVerifier(next)).put("minutes", minutes)
                .put("biometrics", biometrics && Build.VERSION.SDK_INT >= 30));
            if (!previouslyEnabled) ChatAlerts.clear(activity);
        } else {
            JSONObject accounts = previouslyEnabled ? read().optJSONObject("chats") : null;
            if (accounts != null && accounts.length() > 0)
                throw new IllegalStateException("Remove chat locks on this device before disabling app lock.");
            if (!store(activity).edit().remove("lock").commit()) throw new IllegalStateException("Could not remove app lock.");
        }
        if (!store(activity).edit().putBoolean("secureWindow", secure).putBoolean("gallery", gallery).commit()) {
            throw new IllegalStateException("Could not update device privacy.");
        }
        unlocked = true;
        secureWindow();
    }

    void secureWindow() {
        if (enabled(activity) || store(activity).getBoolean("secureWindow", false)) activity.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        else activity.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
    }

    void pause() {
        foreground = false;
        if (viewingProtectedChats) {
            unlocked = false;
            activity.getBridge().getWebView().setVisibility(View.INVISIBLE);
        }
        if (biometric != null) biometric.cancel();
        pausedAt = SystemClock.elapsedRealtime();
    }

    void resume() {
        foreground = true;
        secureWindow();
        if (!enabled(activity)) return;
        long delay = 0;
        boolean allowBiometric = false;
        try {
            JSONObject state = read();
            delay = state.optInt("minutes") * 60_000L;
            allowBiometric = state.optBoolean("biometrics");
        } catch (Exception ignored) {}
        if (pausedAt >= 0 && SystemClock.elapsedRealtime() - pausedAt >= delay) unlocked = false;
        pausedAt = -1;
        if (unlocked || prompt != null) return;
        activity.getBridge().getWebView().setVisibility(View.INVISIBLE);
        EditText input = new EditText(activity);
        input.setSaveEnabled(false);
        input.setInputType(InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_VARIATION_PASSWORD);
        input.setFilters(new android.text.InputFilter[]{new android.text.InputFilter.LengthFilter(12)});
        input.setHint("App PIN");
        AlertDialog.Builder builder = new AlertDialog.Builder(activity).setTitle(chatRequest != null ? "Authenticate for Locked Chats" : "Whisper is locked")
            .setMessage("Enter your local app PIN to continue.").setView(input).setCancelable(false)
            .setPositiveButton("Unlock", null).setNeutralButton("Close app", (dialog, which) -> activity.finish());
        if (allowBiometric && Build.VERSION.SDK_INT >= 30) builder.setNegativeButton("Use biometrics", null);
        prompt = builder.create();
        prompt.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        prompt.show();
        prompt.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(view -> {
            String value = input.getText().toString();
            input.setText("");
            try {
                if (verify(value)) unlock();
                else input.setError("Incorrect PIN.");
            } catch (Exception error) { input.setError(error instanceof IllegalStateException ? error.getMessage() : "App lock storage is unavailable."); }
        });
        if (allowBiometric && Build.VERSION.SDK_INT >= 30)
            prompt.getButton(AlertDialog.BUTTON_NEGATIVE).setOnClickListener(view -> authenticateBiometric(input));
    }

    @android.annotation.TargetApi(30)
    private void authenticateBiometric(EditText input) {
        if (biometric != null) return;
        biometric = new CancellationSignal();
        new BiometricPrompt.Builder(activity).setTitle("Unlock Whisper")
            .setAllowedAuthenticators(android.hardware.biometrics.BiometricManager.Authenticators.BIOMETRIC_STRONG)
            .setNegativeButton("Use PIN", activity.getMainExecutor(), (dialog, which) -> biometric = null)
            .build().authenticate(biometric, activity.getMainExecutor(), new BiometricPrompt.AuthenticationCallback() {
                @Override public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
                    biometric = null;
                    if (foreground) unlock();
                }
                @Override public void onAuthenticationError(int code, CharSequence message) {
                    biometric = null;
                    if (foreground) input.setError("Use the app PIN to continue.");
                }
            });
    }

    private void unlock() {
        if (!foreground) return;
        unlocked = true;
        activity.mlsLifecycle(true);
        activity.getBridge().getWebView().setVisibility(View.VISIBLE);
        if (prompt != null) prompt.dismiss();
        prompt = null;
        if (chatRequest != null) {
            PluginCall call = chatRequest;
            chatRequest = null;
            try { completeChatRequest(call); }
            catch (Exception error) { call.reject("Chat lock storage unavailable."); }
        }
    }
}
