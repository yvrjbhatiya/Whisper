const { firebaseAuth } = require("../config/firebaseAdmin");

async function check() {
  const credential = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON);
  if (credential.project_id !== "whisper-test-4adeb" ||
      !/^[a-z0-9-]+@whisper-test-4adeb\.iam\.gserviceaccount\.com$/.test(credential.client_email) ||
      process.env.FIREBASE_AUTH_EMULATOR_HOST) throw new Error();
  const auth = firebaseAuth();
  delete process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  console.log("Whisper-Test Firebase Admin initialized.");
  try {
    await auth.projectConfigManager().getProjectConfig();
    console.log("Firebase accepted the test credential and allowed a read-only Auth configuration check.");
  } finally {
    await auth.app.delete();
  }
}

check().catch(error => {
  const code = error.code || error.cause?.code;
  console.error("Firebase check failed:", /^[a-z0-9_/-]{1,50}$/i.test(code || "") ? code : "unknown");
  process.exitCode = 1;
});
