package com.whisper.chat;

import android.content.Context;
import android.util.AtomicFile;
import android.util.Base64;
import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Arrays;

final class MlsVault {
    private final AtomicFile record;
    private final String alias;

    MlsVault(Context context, String scope) throws Exception {
        if (scope == null || scope.length() > 512 || (!scope.startsWith("whisper-matrix-stage-1:") && !scope.startsWith("whisper-mls-v1:")))
            throw new IllegalArgumentException("Invalid private storage scope");
        byte[] id = MessageDigest.getInstance("SHA-256").digest(scope.getBytes(StandardCharsets.UTF_8));
        alias = (scope.startsWith("whisper-mls-v1:") ? "whisper_mls_" : "matrix_store_") +
            Base64.encodeToString(id, Base64.NO_WRAP | Base64.URL_SAFE | Base64.NO_PADDING);
        record = new AtomicFile(new File(context.getNoBackupFilesDir(), alias));
    }

    private KeyStore keys() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        return store;
    }

    String read() throws Exception {
        if (!keys().containsAlias(alias)) {
            if (record.getBaseFile().exists()) throw new IllegalStateException("Device key lost");
            return null;
        }
        return SessionTokenStore.unseal(alias, new String(record.readFully(), StandardCharsets.UTF_8));
    }

    void write(String value) throws Exception {
        if (value == null || value.isEmpty() || value.length() > 8192) throw new IllegalArgumentException();
        String sealed = SessionTokenStore.seal(alias, value);
        FileOutputStream stream = record.startWrite();
        try {
            stream.write(sealed.getBytes(StandardCharsets.UTF_8));
            record.finishWrite(stream);
        } catch (Exception failure) {
            record.failWrite(stream);
            throw failure;
        }
    }

    String secret() throws Exception {
        String existing = read();
        if (existing != null) return existing;
        byte[] bytes = new byte[32];
        try {
            new SecureRandom().nextBytes(bytes);
            String encoded = Base64.encodeToString(bytes, Base64.NO_WRAP);
            write(encoded);
            return encoded;
        } finally { Arrays.fill(bytes, (byte) 0); }
    }

    void clear() throws Exception {
        keys().deleteEntry(alias);
        record.delete();
    }
}
