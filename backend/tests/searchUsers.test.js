const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const User = require("../models/User");
const { searchUsers } = require("../controllers/userController");

test("people search excludes blocked accounts in both directions", async (t) => {
  const original = User.find;
  t.after(() => { User.find = original; });
  let query;
  User.find = (value) => { query = value; return { select() { return this; }, limit() { return this; }, lean: async () => [] }; };
  const id = new mongoose.Types.ObjectId();
  const blocked = new mongoose.Types.ObjectId();
  const req = { query: { q: "@sam.*" }, user: { _id: id, blockedUsers: [blocked] } };
  const res = { json(value) { this.value = value; } };
  await searchUsers(req, res);
  assert.equal(String(query._id.$ne), String(id));
  assert.deepEqual(query._id.$nin, [blocked]);
  assert.equal(String(query.blockedUsers.$ne), String(id));
  assert.equal(query.$or[0].username.$regex, "sam\\.\\*");
  assert.deepEqual(res.value.users, []);
});
