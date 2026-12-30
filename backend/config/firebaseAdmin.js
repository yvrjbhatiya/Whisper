let admin;

const localAuthTest = () => process.env.NODE_ENV === "test" && process.env.GCLOUD_PROJECT === "demo-whisper-stage" &&
  !process.env.FIREBASE_SERVICE_ACCOUNT_JSON && process.env.FIREBASE_AUTH_EMULATOR_HOST === "127.0.0.1:9099";
exports.localAuthTest = localAuthTest;

const firebaseAdmin = () => {
  if (admin) return admin;
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (process.env.FIREBASE_AUTH_EMULATOR_HOST) {
    if (!localAuthTest())
      throw new Error("Firebase emulator requires an isolated test project.");
    const firebase = require("firebase-admin");
    if (!firebase.apps.length) firebase.initializeApp({ projectId: "demo-whisper-stage" });
    admin = firebase;
    return admin;
  }
  if (!raw) throw Object.assign(new Error("Firebase Admin is not configured."), { code: "FIREBASE_ADMIN_UNCONFIGURED" });
  const firebase = require("firebase-admin");
  if (!firebase.apps.length) {
    firebase.initializeApp({ credential: firebase.credential.cert(JSON.parse(raw)) });
  }
  admin = firebase;
  return admin;
};

exports.verifyFirebaseToken = (token, checkRevoked = false) => firebaseAdmin().auth().verifyIdToken(token, checkRevoked);
exports.firebaseAuth = () => firebaseAdmin().auth();
exports.firebaseMessaging = () => firebaseAdmin().messaging();
