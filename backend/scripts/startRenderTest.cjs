const fs = require("node:fs");
const checkMongo = require("./checkTestMongo.cjs");

function validateTestEnvironment(env) {
  const credential = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT_JSON);
  if (env.WHISPER_MLS_MODE !== "required" || env.FIREBASE_AUTH_EMULATOR_HOST ||
      env.REDIS_URL || env.SOCKET_IO_REDIS_URL || env.ANDROID_UPDATE_URL ||
      !env.FIREBASE_WEB_API_KEY?.trim() || credential.project_id !== "whisper-test-4adeb" ||
      !/^[a-z0-9-]+@whisper-test-4adeb\.iam\.gserviceaccount\.com$/.test(credential.client_email) ||
      !credential.private_key?.startsWith("-----BEGIN PRIVATE KEY-----")) {
    throw new Error("Invalid test environment");
  }
}

async function start() {
  if (fs.existsSync(".env")) throw new Error("Unexpected dotenv file");
  validateTestEnvironment(process.env);
  process.env.NODE_ENV = "production";
  process.env.WHISPER_DISABLE_DOWNLOADS = "true";
  await require("../config/firebaseAdmin").firebaseAuth().projectConfigManager().getProjectConfig();
  await checkMongo(process.env.MONGO);
  process.env.WHISPER_TEST_TIMINGS = "1";
  require("../index.js");
}

module.exports = validateTestEnvironment;
if (require.main === module) start().catch(() => {
  console.error("Test startup blocked. Check Whisper-Test Firebase, Atlas access and required MLS settings.");
  process.exitCode = 1;
});
