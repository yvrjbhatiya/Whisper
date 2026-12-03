import { initializeApp } from "firebase/app";
import { getAuth, browserLocalPersistence, setPersistence } from "firebase/auth";

const app = initializeApp({
  apiKey: "AIzaSyDhp0T96Kird7Wfs4xm6DPyZoygCiP5Oz4",
  authDomain: "whisper-8efa4.firebaseapp.com",
  projectId: "whisper-8efa4",
});

export const firebaseAuth = getAuth(app);
setPersistence(firebaseAuth, browserLocalPersistence).catch(() => {});
