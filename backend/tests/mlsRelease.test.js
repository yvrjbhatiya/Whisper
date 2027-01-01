const test = require("node:test");
const assert = require("node:assert/strict");
const {validateRelease, validateDatabase} = require("../scripts/startMls.cjs");

test("main MLS startup rejects staging, missing mode, nonproduction and emulator settings", () => {
  const env = {NODE_ENV:"production", WHISPER_MLS_MODE:"required", MONGO:"synthetic",
    FIREBASE_SERVICE_ACCOUNT_JSON:JSON.stringify({project_id:"whisper-8efa4"})};
  validateRelease(env);
  for (const override of [
    {WHISPER_MLS_MODE:undefined}, {WHISPER_MLS_MODE:"off"}, {NODE_ENV:"test"}, {MONGO:""},
    {FIREBASE_AUTH_EMULATOR_HOST:"localhost:9099"}, {WHISPER_TEST_TIMINGS:"1"},
    {FIREBASE_SERVICE_ACCOUNT_JSON:"invalid"}, {FIREBASE_SERVICE_ACCOUNT_JSON:'{"project_id":"whisper-test-4adeb"}'},
  ]) assert.throws(() => validateRelease({...env,...override}));
  validateRelease({...env,WHISPER_MLS_MODE:"frozen",FIREBASE_SERVICE_ACCOUNT_JSON:""});
});

test("release preflight rejects test databases and standalone or non-writable MongoDB", () => {
  const hello = {setName:"rs", isWritablePrimary:true, logicalSessionTimeoutMinutes:30};
  validateDatabase("app",hello);
  validateDatabase("app",{...hello,setName:undefined,msg:"isdbgrid"});
  for (const name of ["","admin","test","whisper_test","whisper_mls_test","whisper_fixture"])
    assert.throws(() => validateDatabase(name,hello));
  for (const override of [{setName:null},{isWritablePrimary:false},{logicalSessionTimeoutMinutes:null}])
    assert.throws(() => validateDatabase("app",{...hello,...override}));
});
