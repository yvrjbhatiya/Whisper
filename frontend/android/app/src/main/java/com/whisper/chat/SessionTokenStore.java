package com.whisper.chat;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

final class SessionTokenStore {
    private static final String APP_PREFS = "whisper_app_session";
    private static final String APP_KEY_ALIAS = "whisper_app_session";

    static synchronized void saveAppSession(Context context, String session) throws Exception {
        save(context, APP_PREFS, APP_KEY_ALIAS, session);
    }

    static synchronized String loadAppSession(Context context) throws Exception {
        return load(context, APP_PREFS, APP_KEY_ALIAS);
    }

    static synchronized String seal(String alias, String value) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, getKey(alias));
        return encode(cipher.getIV()) + ":" +
            encode(cipher.doFinal(value.getBytes(java.nio.charset.StandardCharsets.UTF_8)));
    }

    static synchronized String unseal(String alias, String value) throws Exception {
        String[] parts = value.split(":", 2);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, getKey(alias), new GCMParameterSpec(128, android.util.Base64.decode(parts[0], android.util.Base64.NO_WRAP)));
        return new String(cipher.doFinal(android.util.Base64.decode(parts[1], android.util.Base64.NO_WRAP)), java.nio.charset.StandardCharsets.UTF_8);
    }

    private static String encode(byte[] value) {
        return android.util.Base64.encodeToString(value, android.util.Base64.NO_WRAP);
    }

    static synchronized String localPinVerifier(String alias, String pin) throws Exception {
        String name = alias + "_verifier";
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        java.security.Key key = store.getKey(name, null);
        if (key == null) {
            KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_HMAC_SHA256, "AndroidKeyStore");
            generator.init(new KeyGenParameterSpec.Builder(name, KeyProperties.PURPOSE_SIGN | KeyProperties.PURPOSE_VERIFY)
                .setDigests(KeyProperties.DIGEST_SHA256).build());
            key = generator.generateKey();
        }
        javax.crypto.Mac mac = javax.crypto.Mac.getInstance("HmacSHA256");
        mac.init(key);
        return encode(mac.doFinal(pin.getBytes(java.nio.charset.StandardCharsets.US_ASCII)));
    }

    private static void save(Context context, String name, String alias, String token) throws Exception {
        SharedPreferences prefs = context.getSharedPreferences(name, Context.MODE_PRIVATE);
        if (token == null || token.isEmpty()) {
            commit(prefs.edit().remove("session_token").remove("session_iv"));
            return;
        }
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, getKey(alias));
        byte[] encrypted = cipher.doFinal(token.getBytes(java.nio.charset.StandardCharsets.UTF_8));
        commit(prefs.edit().putString("session_token", android.util.Base64.encodeToString(encrypted, android.util.Base64.NO_WRAP))
            .putString("session_iv", android.util.Base64.encodeToString(cipher.getIV(), android.util.Base64.NO_WRAP)));
    }

    private static void commit(SharedPreferences.Editor edit) {
        if (!edit.commit()) throw new IllegalStateException("Credential storage could not be updated.");
    }

    private static String load(Context context, String name, String alias) throws Exception {
        SharedPreferences prefs = context.getSharedPreferences(name, Context.MODE_PRIVATE);
        String encrypted = prefs.getString("session_token", "");
        String iv = prefs.getString("session_iv", "");
        if (encrypted.isEmpty() || iv.isEmpty()) return "";
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, getKey(alias), new GCMParameterSpec(128, android.util.Base64.decode(iv, android.util.Base64.NO_WRAP)));
        return new String(cipher.doFinal(android.util.Base64.decode(encrypted, android.util.Base64.NO_WRAP)), java.nio.charset.StandardCharsets.UTF_8);
    }

    private static SecretKey getKey(String alias) throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        java.security.Key existing = store.getKey(alias, null);
        if (existing instanceof SecretKey) return (SecretKey) existing;
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setRandomizedEncryptionRequired(true)
            .build());
        return generator.generateKey();
    }

    private SessionTokenStore() {}
}
