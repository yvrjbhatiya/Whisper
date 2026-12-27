import { initializeApp } from "firebase/app";
import { Capacitor } from "@capacitor/core";
import { getAuth, browserLocalPersistence, indexedDBLocalPersistence, setPersistence } from "firebase/auth";

const app = initializeApp({
  apiKey: "AIzaSyDhp0T96Kird7Wfs4xm6DPyZoygCiP5Oz4",
  authDomain: "whisper-8efa4.firebaseapp.com",
  projectId: "whisper-8efa4",
});

export const firebaseAuth = getAuth(app);
setPersistence(firebaseAuth, Capacitor.getPlatform() === "android" ? indexedDBLocalPersistence : browserLocalPersistence).catch(() => {});
