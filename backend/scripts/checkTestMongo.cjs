const fs = require("node:fs");
const path = require("node:path");
const { parse } = require("dotenv");
const { MongoClient } = require("mongoose").mongo;

async function check(MONGO) {
  const dbName = "whisper_test";
  const uri = new URL(MONGO);
  if (uri.protocol !== "mongodb+srv:" || !uri.hostname.endsWith(".mongodb.net") ||
      uri.pathname !== "/" + dbName || uri.username !== dbName || !uri.password ||
      uri.search !== "?authSource=admin&retryWrites=true&w=majority" || uri.hash) {
    throw new Error("Invalid test configuration");
  }
  const client = new MongoClient(MONGO, { serverSelectionTimeoutMS: 10000, maxPoolSize: 1 });
  try {
    const db = client.db(dbName);
    await db.command({ ping: 1 });
    console.log("Test database connection passed.");
    const { authInfo } = await db.command({ connectionStatus: 1 });
    const roles = authInfo?.authenticatedUserRoles ?? [];
    if (roles.length !== 1 || roles[0].db !== dbName || roles[0].role !== "readWrite") {
      throw Object.assign(new Error("Review Atlas test permissions"), {code:"TEST_ROLE_MISMATCH"});
    }
    console.log("Confirmed readWrite on whisper_test only.");
  } finally {
    await client.close();
  }
}

module.exports = check;
if (require.main === module) Promise.resolve().then(() => {
  const { MONGO } = parse(fs.readFileSync(path.join(__dirname, "../.whisper-test/mongo.env")));
  return check(MONGO);
}).catch(error => {
  const code = error.cause?.code ?? error.code ?? error.name;
  console.error("Test check failed:", /^[a-zA-Z0-9_]{1,40}$/.test(code) ? code : "unknown");
  process.exitCode = 1;
});
