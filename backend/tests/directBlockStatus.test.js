const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const Room = require("../models/Room");
const Message = require("../models/Message");
const User = require("../models/User");
const { listRooms } = require("../controllers/roomController");

const originalFind = Room.find;
const originalAggregate = Message.aggregate;
const originalRoomAggregate = Room.aggregate;
const originalUserFind = User.find;
after(() => { Room.find = originalFind; Room.aggregate = originalRoomAggregate; Message.aggregate = originalAggregate; User.find = originalUserFind; });

function mockRooms(room, peer) {
  Room.find = () => ({ select() { return this; }, sort() { return this; }, lean: async () => [room] });
  User.find = () => ({ select() { return this; }, lean: async () => [peer] });
}

test("direct room status distinguishes who blocked whom without exposing block lists", async () => {
  const viewer = { _id: "viewer", username: "viewer", blockedUsers: [] };
  const peer = { _id: "peer", username: "peer", blockedUsers: [] };
  const room = { _id: "room", roomName: "dm-test", isDirect: true, members: [viewer._id, peer._id], admins: [] };
  mockRooms(room, peer);
  Room.aggregate = async () => [];
  Message.aggregate = async () => [];
  const req = { user: viewer };
  const read = async () => { let result; await listRooms(req, { json: (body) => { result = body[0]; } }); return result; };

  let result = await read();
  assert.equal(result.blockedByYou, false);
  assert.equal(result.blockedByPeer, false);
  peer.blockedUsers = ["viewer"];
  result = await read();
  assert.equal(result.blockedByPeer, true);
  assert.equal(result.blockedByYou, false);
  assert.equal("blockedUsers" in result, false);
  peer.blockedUsers = [];
  viewer.blockedUsers = ["peer"];
  result = await read();
  assert.equal(result.blockedByYou, true);
  assert.equal(result.blockedByPeer, false);
  viewer.blockedUsers = [];
  result = await read();
  assert.equal(result.blockedByYou, false);
  assert.equal(result.blockedByPeer, false);
});

test("last message preview remains available when unread counts fail", async () => {
  const viewer = { _id: "viewer", username: "viewer", blockedUsers: [] };
  const peer = { _id: "peer", username: "peer", blockedUsers: [] };
  const room = { _id: "room", roomName: "dm-test", isDirect: true, members: [viewer._id, peer._id], admins: [] };
  mockRooms(room, peer);
  const timestamp = new Date();
  Room.aggregate = async () => [{ _id: "dm-test", message: { text: "Last message", timestamp } }];
  Message.aggregate = async () => { throw new Error("unread count unavailable"); };
  const originalError = console.error;
  console.error = () => {};
  try {
    let result;
    await listRooms({ user: viewer }, { json: (body) => { result = body[0]; } });
    assert.equal(result.preview.text, "Last message");
    assert.equal(result.preview.voice, false);
    assert.equal(result.unreadCount, 0);
  } finally { console.error = originalError; }
});

test("unread counts exclude hidden and cleared messages", async () => {
  const clearedAt = new Date("2025-01-01T12:00:00Z");
  const peer = { _id: "peer", username: "peer" };
  mockRooms({ _id: "room", roomName: "dm-test", isDirect: true, members: ["viewer", "peer"], admins: [] }, peer);
  Room.aggregate = async () => [];
  Message.aggregate = async ([{ $match }]) => {
    assert.deepEqual($match.$or, [{ room: "dm-test", timestamp: { $gt: clearedAt } }]);
    assert.deepEqual($match._id, { $nin: ["hidden"] });
    assert.deepEqual($match.deleted, { $ne: true });
    return [{ _id: "dm-test", count: 2 }];
  };
  let result;
  await listRooms({ user: { _id: "viewer", clearedRooms: [{ room: "dm-test", clearedAt }], hiddenMessages: ["hidden"] } }, {
    json: (body) => { result = body[0]; },
  });
  assert.equal(result.unreadCount, 2);
});
