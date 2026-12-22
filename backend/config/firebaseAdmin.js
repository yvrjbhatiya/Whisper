let admin;

const firebaseAdmin = () => {
  if (admin) return admin;
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!raw) throw new Error("Firebase Admin is not configured.");
  const firebase = require("firebase-admin");
  if (!firebase.apps.length) {
    firebase.initializeApp({ credential: firebase.credential.cert(JSON.parse(raw)) });
  }
  admin = firebase;
  return admin;
};

exports.verifyFirebaseToken = (token) => firebaseAdmin().auth().verifyIdToken(token);
exports.firebaseAuth = () => firebaseAdmin().auth();
exports.firebaseMessaging = () => firebaseAdmin().messaging();
