import { firebaseAuth } from "./firebaseAuth";

export const isFirebaseToken = (token) => typeof token === "string" && token.split(".").length === 3;

// Firebase owns refresh credentials. Never store a password or invent a permanent token.
export async function currentSessionToken(previousToken, forceRefresh = false) {
  if (!isFirebaseToken(previousToken)) return previousToken;
  await firebaseAuth.authStateReady();
  const currentUser = firebaseAuth.currentUser;
  if (!currentUser) return null;
  // Do not use a different Firebase account to retry an old account's request.
  let subject;
  try {
    const payload = previousToken.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const bytes = Uint8Array.from(atob(payload), (char) => char.charCodeAt(0));
    subject = JSON.parse(new TextDecoder().decode(bytes)).sub;
  } catch { return null; }
  if (subject !== currentUser.uid) {
    const error = new Error("The signed-in account changed.");
    error.code = "auth/session-changed";
    throw error;
  }
  const token = await currentUser.getIdToken(forceRefresh);
  if (firebaseAuth.currentUser !== currentUser) return null;
  if (token !== previousToken) window.dispatchEvent(new CustomEvent("whisper:token-refreshed", { detail: { previousToken, token } }));
  return token;
}

export function sessionIsInvalid(error) {
  return ["auth/user-token-expired", "auth/invalid-user-token", "auth/user-disabled", "auth/user-not-found"].includes(error?.code);
}

export function reportUnauthorized(token, previousToken = token) {
  window.dispatchEvent(new CustomEvent("whisper:unauthorized", { detail: { token, previousToken } }));
}
