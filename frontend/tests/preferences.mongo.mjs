import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { testAuth } from "./mls/firebase.mjs";

const require = createRequire(new URL("../../backend/package.json", import.meta.url));
const fixture = await testAuth([]);
try {
  const User = require("./models/User");
  const { updateProfile, toggleBlock } = require("./controllers/userController");
  const { changesPublicProfile } = require("./services/chatSync");
  const ids = [new User()._id, new User()._id];
  const user = await User.create({ username: "settings_test", notificationSettings: {sender:false, previews:false}, blockedUsers: ids });
  const settingsEvents = [];
  const io = {
    to(target) {
      return {
        except() { return this; },
        emit(event, payload) {
          if (event === "accountSettingsUpdated") settingsEvents.push({ target, payload });
        }
      };
    }
  };
  await Promise.all(ids.map((_id,i) => User.create({ _id, username:"peer_"+i })));
  const invoke = async (handler, body, params = {}) => {
    const snapshot = await User.findById(user.id);
    let status = 200, response;
    await handler({ user:snapshot, body, params, app:{ get:()=>io } },
      { status(value) { status=value; return this; }, json(result) { response=result; } });
    assert.equal(status, 200);
    return response.user;
  };
  const results = await Promise.all([
    invoke(updateProfile, { privacySettings:{readReceipts:false} }),
    invoke(updateProfile, { privacySettings:{typing:false} }),
    invoke(updateProfile, { notificationSettings:{direct:false} }),
    invoke(updateProfile, { notificationSettings:{rooms:false} }),
    ...ids.map(userId => invoke(toggleBlock, { blocked:false }, {userId})),
  ]);
  const latest = results.sort((a,b) => b.profileRevision - a.profileRevision)[0];
  assert.equal(latest.profileRevision, 6);
  assert.equal(settingsEvents.length, 6);
  for (const { target, payload } of settingsEvents) {
    assert.equal(target, "user:" + user.id);
    assert.equal(String(payload.id), user.id);
    assert.equal(Object.hasOwn(payload, "email"), false);
    assert.equal(Object.hasOwn(payload, "password"), false);
  }
  assert.deepEqual(latest.blockedUsers, []);
  assert.deepEqual(latest.notificationSettings, { enabled:true, direct:false, rooms:false, sender:false, previews:false });
  assert.equal(latest.privacySettings.typing,false);
  assert.equal(latest.privacySettings.readReceipts,false);
  const changed = await invoke(updateProfile, {privacySettings:{readReceipts:true}});
  assert.equal(changed.privacySettings.typing,false);
  assert.equal(changed.privacySettings.readReceipts,true);
  const profileChange = fields => changesPublicProfile({operationType:"update",fields});
  assert.equal(profileChange(["privacySettings.readReceipts","profileRevision"]),false);
  assert.equal(profileChange(["privacySettings.lastSeen"]),true);
  assert.equal(profileChange(["privacySettings.except.0"]),true);
  console.log("MongoDB concurrent preference and unblock writes, revision order and privacy change classification passed");
} finally { await fixture.close(); }
