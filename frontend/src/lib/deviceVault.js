import { Capacitor, registerPlugin } from "@capacitor/core";

export const vault = registerPlugin("MlsVault");
async function deviceKeys() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("whisper-device-storage-keys", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("devices");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function record(db, id, value) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction("devices", value ? "readwrite" : "readonly");
    const devices = tx.objectStore("devices");
    const request = value ? devices.add(value, id) : devices.get(id);
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(tx.error || new Error("Device storage unavailable."));
  });
}

export async function storageSecret(id) {
  if (Capacitor.getPlatform() === "android") {
    const {value} = await vault.access({scope:id,operation:"secret"});
    const bytes = Uint8Array.from(atob(value), character => character.charCodeAt(0));
    if (bytes.length !== 32) throw new Error("Device storage unavailable.");
    return bytes;
  }
  const db = await deviceKeys();
  try {
    const saved = await record(db, id);
    if (saved) {
      return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: saved.iv,
        additionalData: new TextEncoder().encode(id) }, saved.key, saved.ciphertext));
    }
    const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const secret = crypto.getRandomValues(new Uint8Array(32));
    try {
      const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv,
        additionalData: new TextEncoder().encode(id) }, key, secret);
      await record(db, id, { ciphertext, iv, key });
      return secret;
    } catch (error) {
      secret.fill(0);
      throw error;
    }
  } finally {
    db.close();
  }
}
