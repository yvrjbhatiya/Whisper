const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const Room = require("../models/Room");
const Message = require("../models/Message");
const { listRooms } = require("../controllers/roomController");

const originalFind = Room.find;
const originalAggregate = Message.aggregate;
after(() => { Room.find = originalFind; Message.aggregate = originalAggregate; });

test("direct room status distinguishes who blocked whom without exposing block lists", async () => {
  const viewer = { _id: "viewer", username: "viewer", blockedUsers: [] };
  const peer = { _id: "peer", username: "peer", blockedUsers: [] };
  const room = { roomName: "dm-test", isDirect: true, members: [viewer, peer], admins: [] };
  Room.find = () => ({ populate: () => ({ sort: async () => [room] }) });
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
  const room = { roomName: "dm-test", isDirect: true, members: [viewer, peer], admins: [] };
  Room.find = () => ({ populate: () => ({ sort: async () => [room] }) });
  const timestamp = new Date();
  Message.aggregate = async (pipeline) => {
    if (pipeline.some((stage) => stage.$sort)) return [{ _id: "dm-test", message: { text: "Last message", timestamp } }];
    throw new Error("unread count unavailable");
  };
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
