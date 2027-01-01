import { initializeApp } from "firebase/app";
import { Capacitor } from "@capacitor/core";
import { getAuth, connectAuthEmulator, browserLocalPersistence, indexedDBLocalPersistence, setPersistence } from "firebase/auth";

const app = initializeApp(import.meta.env.MODE === "render-test" ? import.meta.env.VITE_RENDER_TEST_FIREBASE :
  import.meta.env.MODE === "mls-stage" ? {
  apiKey: "unconfigured-stage",
  projectId: "demo-whisper-stage",
  authDomain: "demo-whisper-stage.firebaseapp.com",
} : {
  apiKey: "AIzaSyDhp0T96Kird7Wfs4xm6DPyZoygCiP5Oz4",
  authDomain: "whisper-8efa4.firebaseapp.com",
  projectId: "whisper-8efa4",
});

export const firebaseAuth = getAuth(app);
if (import.meta.env.MODE === "mls-stage" && import.meta.env.VITE_STAGE_AUTH_EMULATOR === "true" &&
    (location.hostname === "127.0.0.1" || (Capacitor.getPlatform() === "android" && location.origin === "https://localhost"))) {
  connectAuthEmulator(firebaseAuth, "http://127.0.0.1:9099", { disableWarnings: true });
}
setPersistence(firebaseAuth, Capacitor.getPlatform() === "android" ? indexedDBLocalPersistence : browserLocalPersistence).catch(() => {});
