package com.whisper.chat;

import android.app.AlertDialog;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.text.InputType;
import android.view.View;
import android.view.WindowManager;
import android.widget.EditText;
import com.getcapacitor.JSObject;
import java.security.MessageDigest;
import org.json.JSONObject;

final class AppLock {
    private static final String ALIAS = "whisper_app_lock_v1";
    private final MainActivity activity;
    private AlertDialog prompt;
    private volatile boolean foreground;

    AppLock(MainActivity activity) { this.activity = activity; }

    boolean canUseVault() { return foreground && !enabled(activity); }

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

    JSObject settings() {
        return new JSObject().put("enabled", enabled(activity))
            .put("secureWindow", store(activity).getBoolean("secureWindow", false))
            .put("gallery", gallery(activity)).put("gallerySupported", Build.VERSION.SDK_INT >= 29);
    }

    void configure(boolean secure, boolean gallery) {
        if (!canUseVault()) throw new IllegalStateException("Device privacy unavailable.");
        if (!store(activity).edit().putBoolean("secureWindow", secure).putBoolean("gallery", gallery).commit()) {
            throw new IllegalStateException("Could not update device privacy.");
        }
        secureWindow();
    }

    void secureWindow() {
        if (enabled(activity) || store(activity).getBoolean("secureWindow", false)) activity.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        else activity.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
    }

    void pause() { foreground = false; }

    void resume() {
        foreground = true;
        secureWindow();
        if (!enabled(activity) || prompt != null) return;
        activity.getBridge().getWebView().setVisibility(View.INVISIBLE);
        EditText input = new EditText(activity);
        input.setSaveEnabled(false);
        input.setInputType(InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_VARIATION_PASSWORD);
        input.setFilters(new android.text.InputFilter[]{new android.text.InputFilter.LengthFilter(12)});
        input.setHint("Current PIN");
        prompt = new AlertDialog.Builder(activity).setTitle("Remove previous locks")
            .setMessage("Whisper no longer uses app or chat locks. Enter your existing PIN once to remove them for all accounts on this phone. Previously hidden chats will return to your chat list.")
            .setView(input).setCancelable(false).setPositiveButton("Remove locks", null)
            .setNeutralButton("Close app", (dialog, which) -> activity.finish()).create();
        prompt.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        prompt.show();
        prompt.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(view -> {
            String pin = input.getText().toString();
            input.setText("");
            try {
                if (!foreground || !verify(pin)) {
                    input.setError("Incorrect PIN.");
                    return;
                }
                if (!store(activity).edit().remove("lock").commit()) {
                    input.setError("Could not remove previous locks.");
                    return;
                }
                prompt.dismiss();
                prompt = null;
                secureWindow();
                activity.getBridge().getWebView().setVisibility(View.VISIBLE);
                activity.getBridge().triggerWindowJSEvent("whisper:privacy-ready");
                activity.mlsLifecycle(true);
            } catch (Exception error) {
                input.setError(error instanceof IllegalStateException ? error.getMessage() : "Device privacy unavailable.");
            }
        });
    }
}
