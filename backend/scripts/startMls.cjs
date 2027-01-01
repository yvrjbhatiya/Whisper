function validateRelease(env) {
  if (env.NODE_ENV !== "production" || !["required", "frozen"].includes(env.WHISPER_MLS_MODE))
    throw Error("Expected production with explicit required or frozen MLS mode.");
  if (!env.MONGO || env.FIREBASE_AUTH_EMULATOR_HOST || env.WHISPER_TEST_TIMINGS)
    throw Error("Check database and remove test flags.");
  if (env.WHISPER_MLS_MODE === "frozen") return;
  let project;
  try { project = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT_JSON).project_id; } catch {}
  if (project !== "whisper-8efa4")
    throw Error("Expected the main Whisper Firebase project.");
}

function validateDatabase(name, hello) {
  if (!name || ["admin", "config", "local", "test", "whisper_test", "whisper_fixture", "whisper_mls_test"].includes(name) ||
      !hello.isWritablePrimary || !(hello.setName || hello.msg === "isdbgrid") ||
      !Number.isInteger(hello.logicalSessionTimeoutMinutes))
    throw Error("Expected a writable application database with replica set or mongos sessions.");
}

async function start() {
  require("dotenv").config();
  validateRelease(process.env);
  if (process.env.WHISPER_MLS_MODE === "required") {
    require("../config/firebaseAdmin").firebaseAuth();
    const { MongoClient } = require("mongoose").mongo;
    const client = new MongoClient(process.env.MONGO, { serverSelectionTimeoutMS: 10000 });
    try {
      const db = client.db();
      validateDatabase(db.databaseName, await db.command({hello: 1}));
    } finally {
      await client.close();
    }
  }
  require("../index.js");
}

if (require.main === module) start().catch(() => {
  console.error("Whisper MLS startup blocked. Check release mode, main Firebase credentials and MongoDB replica set.");
  process.exit(1);
});
module.exports = { validateRelease, validateDatabase };
