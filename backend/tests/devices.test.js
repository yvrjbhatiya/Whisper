const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const firebase = require("../config/firebaseAdmin");
const Session = require("../models/Session");
const User = require("../models/User");
const DeviceToken = require("../models/DeviceToken");

test("revoked Firebase sign-ins stay revoked after token refresh and cannot revoke another user's device", async (t) => {
  const originals = { verify: firebase.verifyFirebaseToken, findOne: Session.findOne, findOneAndUpdate: Session.findOneAndUpdate, updateOne: Session.updateOne, user: User.findOne, deleteMany: DeviceToken.deleteMany };
  const sessions = new Map();
  let upserts = 0;
  const userId = new mongoose.Types.ObjectId();
  const otherId = new mongoose.Types.ObjectId();
  firebase.verifyFirebaseToken = async (token) => ({ uid: "uid-one", auth_time: token === "fixture.new-login.signature" ? 2 : 1 });
  Session.findOne = async ({ tokenHash }) => sessions.get(tokenHash) || null;
  Session.findOneAndUpdate = async ({ tokenHash }, update) => {
    upserts++;
    if (!sessions.has(tokenHash)) sessions.set(tokenHash, { ...update.$setOnInsert, _id: new mongoose.Types.ObjectId(), revokedAt: null });
    return sessions.get(tokenHash);
  };
  Session.updateOne = async (query, update) => {
    const target = [...sessions.values()].find((item) => String(item._id) === String(query._id) && (!query.userId || String(query.userId) === String(item.userId)) && !item.revokedAt);
    if (!target) return { matchedCount: 0 };
    Object.assign(target, update.$set);
    return { matchedCount: 1 };
  };
  User.findOne = async () => ({ _id: userId });
  DeviceToken.deleteMany = async () => {};
  delete require.cache[require.resolve("../controllers/userController")];
  const controller = require("../controllers/userController");
  t.after(() => { firebase.verifyFirebaseToken = originals.verify; Session.findOne = originals.findOne; Session.findOneAndUpdate = originals.findOneAndUpdate; Session.updateOne = originals.updateOne; User.findOne = originals.user; DeviceToken.deleteMany = originals.deleteMany; delete require.cache[require.resolve("../controllers/userController")]; });

  const first = await controller.getSession("fixture.original.signature", "Android");
  assert.equal(String((await controller.getSession("fixture.refreshed.signature", "Android")).session._id), String(first.session._id));
  assert.equal(upserts, 1);
  const response = () => ({ statusCode: 200, status(code) { this.statusCode = code; return this; }, json(data) { this.data = data; return this; } });
  const foreign = response();
  await controller.revokeSession({ params: { id: String(first.session._id) }, user: { _id: otherId }, app: { get: () => null } }, foreign);
  assert.equal(foreign.statusCode, 404);
  const owned = response();
  await controller.revokeSession({ params: { id: String(first.session._id) }, user: { _id: userId }, app: { get: () => null } }, owned);
  assert.equal(owned.statusCode, 200);
  assert.equal(await controller.getSession("fixture.refreshed.signature", "Android"), null);
  assert.ok(await controller.getSession("fixture.new-login.signature", "Android"));
});
