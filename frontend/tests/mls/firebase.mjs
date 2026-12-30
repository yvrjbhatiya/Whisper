import assert from "node:assert/strict";
import { once } from "node:events";
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { resolve } from "node:path";
import { createServer } from "node:net";

const require = createRequire(new URL("../../../backend/package.json", import.meta.url));

export async function testAuth(accounts,{replica=false}={}) {
  assert.ok(process.env.MONGOD_BINARY);
  Object.assign(process.env, {NODE_ENV:"test", FIREBASE_SERVICE_ACCOUNT_JSON:"", FIREBASE_AUTH_EMULATOR_HOST:"127.0.0.1:9099",
    GCLOUD_PROJECT:"demo-whisper-stage", REDIS_URL:"", GOOGLE_APPLICATION_CREDENTIALS:""});
  const { createApp } = require("./node_modules/.cache/whisper-firebase-test/node_modules/firebase-tools/lib/emulator/auth/server.js");
  const auth = await createApp("demo-whisper-stage", 2);
  const emulator = auth.listen(9099, "127.0.0.1");
  await once(emulator,"listening");
  const mongoose = require("mongoose");
  const path = await mkdtemp(resolve("../backend/node_modules/.cache/firebase-mls-"));
  const listener = createServer().listen(0, "127.0.0.1");
  await once(listener, "listening");
  const port = listener.address().port;
  listener.close();
  const startDB = () => spawn(process.env.MONGOD_BINARY, ["--bind_ip","127.0.0.1","--port",String(port),"--dbpath",path,"--quiet",...(replica ? ["--replSet","whisperTest","--oplogSize","64"] : [])],
    {windowsHide:true,stdio:"ignore"});
  let db = startDB();
  const url = "mongodb://127.0.0.1:" + port + "/whisper_mls_test";
  const options = {serverSelectionTimeoutMS:30000};
  async function initialize() {
    if (replica) {
      const local = new mongoose.mongo.MongoClient(url,{...options,directConnection:true});
      try {
        await local.db("admin").command({replSetInitiate:{_id:"whisperTest",members:[{_id:0,host:"127.0.0.1:"+port}]}});
      } finally { await local.close(); }
    }
    await mongoose.connect(url,replica ? {...options,replicaSet:"whisperTest",writeConcern:{w:"majority",j:true}} : options);
  }
  async function restartDB() {
    assert.ok(replica);
    const stopped = once(db,"exit");
    db.kill("SIGKILL");
    await stopped;
    db = startDB();
    await mongoose.connection.db.admin().command({ping:1});
  }
  async function close() {
    emulator.close();
    await mongoose.disconnect();
    if (db.exitCode === null && db.signalCode === null) { const done = once(db,"exit"); db.kill(); await done; }
    await rm(path, {recursive:true, force:true, maxRetries:3});
  }
  try {
    await initialize();
    const User = require("./models/User");
    const { firebaseAuth } = require("./config/firebaseAdmin");
    for (const account of accounts) {
      account.email = randomUUID() + "@example.invalid";
      account.secret = randomUUID();
      await firebaseAuth().createUser({uid:account.firebaseUid,email:account.email,password:account.secret,emailVerified:true});
      await User.create({...account.user, _id:account.user.id, email:account.email,firebaseUid:account.firebaseUid});
    }
    const controller = require("./controllers/userController");
    return {
      mount(app) {
        app.get("/api/users/me",controller.authenticate,controller.me);
      },
      close,restartDB,
    };
  } catch(error) { await close(); throw error; }
}
