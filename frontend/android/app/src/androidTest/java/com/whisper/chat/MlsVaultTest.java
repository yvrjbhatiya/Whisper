package com.whisper.chat;

import android.content.Context;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import androidx.test.platform.app.InstrumentationRegistry;
import androidx.test.core.app.ActivityScenario;
import androidx.lifecycle.Lifecycle;
import java.security.KeyStore;
import java.util.UUID;
import org.junit.Test;
import static org.junit.Assert.*;

public class MlsVaultTest {
    @Test public void vaultAccessFollowsActivityAndReopensSameKey() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        assertFalse(AppLock.enabled(context));
        String scope = "whisper-matrix-stage-1:" + UUID.randomUUID();
        MlsVault vault = new MlsVault(context, scope);
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            String secret = vault.secret();
            scenario.onActivity(activity -> assertTrue(activity.appLock.canUseVault()));
            scenario.moveToState(Lifecycle.State.CREATED);
            scenario.onActivity(activity -> assertFalse(activity.appLock.canUseVault()));
            scenario.moveToState(Lifecycle.State.RESUMED);
            scenario.recreate();
            scenario.onActivity(activity -> assertTrue(activity.appLock.canUseVault()));
            assertTrue(secret.equals(new MlsVault(context, scope).secret()));
        } finally { vault.clear(); }
    }

    @Test public void deviceScopesAreIsolatedAndKeyLossFailsClosed() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        String scope = "whisper-matrix-stage-1:" + UUID.randomUUID();
        MlsVault key = new MlsVault(context, scope);
        MlsVault other = new MlsVault(context, scope + "2");
        try {
            String secret = key.secret();
            assertTrue(Base64.decode(secret, Base64.NO_WRAP).length == 32);
            assertTrue(secret.equals(new MlsVault(context, scope).secret()));
            assertFalse(secret.equals(other.secret()));
            assertTrue(key.secret().equals(secret));
            KeyStore store = KeyStore.getInstance("AndroidKeyStore");
            store.load(null);
            String alias = "matrix_store_" + Base64.encodeToString(java.security.MessageDigest.getInstance("SHA-256")
                .digest(scope.getBytes(java.nio.charset.StandardCharsets.UTF_8)), Base64.NO_WRAP | Base64.URL_SAFE | Base64.NO_PADDING);
            assertEquals(KeyProperties.KEY_ALGORITHM_AES, store.getKey(alias, null).getAlgorithm());
            assertNull(store.getKey(alias, null).getEncoded());
            store.deleteEntry(alias);
            try {
                key.secret();
                fail("Lost hardware-bound key must require recovery");
            } catch (IllegalStateException expected) { assertEquals("Device key lost", expected.getMessage()); }
        } finally { key.clear(); other.clear(); }
    }
}
