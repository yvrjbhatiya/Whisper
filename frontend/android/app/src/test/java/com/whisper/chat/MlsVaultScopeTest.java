package com.whisper.chat;

import org.junit.Test;
import static org.junit.Assert.*;

public class MlsVaultScopeTest {
    private static final String OWNER = "0123456789abcdef01234567";
    private static final String ROOM = "mls:aaaaaaaaaaaaaaaaaaaaaaaa";

    @Test public void onlyRelatedProductionScopesAreAccepted() {
        String prefix = "whisper-mls-v1:" + OWNER;
        String suffix = ":" + ROOM + ":" + OWNER + ":pending:";
        assertTrue(MlsVaultPlugin.allowedScope("whisper-mls-v1:mls-directory:" + OWNER + ":pending:directory", false));
        assertTrue(MlsVaultPlugin.allowedScope(prefix + suffix + ROOM, false));
        assertTrue(MlsVaultPlugin.allowedScope(prefix + ".01234567-1111-2222-3333-445566778899" + suffix + ROOM, false));
        assertFalse(MlsVaultPlugin.allowedScope(prefix + suffix + "mls:" + OWNER, false));
        assertFalse(MlsVaultPlugin.allowedScope(prefix + suffix + "directory", false));
        assertFalse(MlsVaultPlugin.allowedScope("", false));
    }

    @Test public void fixturesAreDebugOnly() {
        String scope = "whisper-matrix-stage-1:whisper-mls-probe:" + OWNER;
        assertFalse(MlsVaultPlugin.allowedScope(scope, false));
        assertTrue(MlsVaultPlugin.allowedScope(scope, true));
    }
}
