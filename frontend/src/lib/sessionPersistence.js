import { Capacitor } from "@capacitor/core";
import { nativeStorage } from "./localDb";

export const sessionKey = "whisperSession";
export const usesNativeSession = Capacitor.getPlatform() === "android";
const signedOutKey = "whisperNativeSignedOut";
let vaultWrites = Promise.resolve();

export function parseSession(raw) {
  try {
    const session = JSON.parse(raw);
    return session?.token && session?.user?.id && session?.user?.username ? session : null;
  } catch { return null; }
}

export function readWebSession() {
  try { return parseSession(localStorage.getItem(sessionKey)); } catch { return null; }
}

export function persistSession(session) {
  const raw = session ? JSON.stringify(session) : "";
  if (!usesNativeSession) {
    if (session) localStorage.setItem(sessionKey, raw);
    else localStorage.removeItem(sessionKey);
    return Promise.resolve();
  }
  if (!session) {
    try {
      localStorage.setItem(signedOutKey, "1");
      localStorage.removeItem(sessionKey);
    } catch { /* empty */ }
  }
  const write = vaultWrites.catch(() => {}).then(async () => {
    await nativeStorage.writeSession({ session: raw });
    try {
      localStorage.removeItem(sessionKey);
      if (session) localStorage.removeItem(signedOutKey);
    } catch { /* empty */ }
  });
  vaultWrites = write;
  return write;
}

export async function restoreNativeSession() {
  let signedOut = false;
  try { signedOut = localStorage.getItem(signedOutKey) === "1"; } catch { /* empty */ }
  if (signedOut) {
    await persistSession(null);
    return null;
  }
  const saved = parseSession((await nativeStorage.readSession()).session);
  if (saved) {
    try { localStorage.removeItem(sessionKey); } catch { /* empty */ }
    return saved;
  }
  const legacy = readWebSession();
  if (legacy) await persistSession(legacy);
  return legacy;
}
