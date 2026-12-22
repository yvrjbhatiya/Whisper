const test = require("node:test");
const assert = require("node:assert/strict");
const User = require("../models/User");
const Room = require("../models/Room");
const rooms = require("../controllers/roomController");

const caller = "507f1f77bcf86cd799439011";
const target = "507f1f77bcf86cd799439012";
function response() {
  return { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
}

test("chat preferences require membership", async (t) => {
  t.mock.method(Room, "findOne", async () => ({ roomName: "room", members: [target] }));
  const res = response();
  await rooms.updatePreferences({ params: { roomName: "room" }, user: { _id: caller }, body: { muted: true } }, res);
  assert.equal(res.statusCode, 403);
});

test("chat preferences reject non-boolean settings", async (t) => {
  t.mock.method(Room, "findOne", async () => ({ roomName: "room", members: [caller] }));
  const res = response();
  await rooms.updatePreferences({ params: { roomName: "room" }, user: { _id: caller }, body: { muted: "true" } }, res);
  assert.equal(res.statusCode, 400);
});

test("mute and archive update only the caller's preferences", async (t) => {
  t.mock.method(Room, "findOne", async () => ({ roomName: "room", members: [caller] }));
  let update;
  t.mock.method(User, "updateOne", async (query, body) => { update = { query, body }; });
  const res = response();
  await rooms.updatePreferences({ params: { roomName: "room" }, user: { _id: caller }, body: { muted: true, archived: false } }, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(update, { query: { _id: caller }, body: { $addToSet: { mutedRooms: "room" }, $pull: { archivedRooms: "room" } } });
});

