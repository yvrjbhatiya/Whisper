const { test } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const Room = require("../models/Room");
const Message = require("../models/Message");
const { markRoomRead } = require("../controllers/roomController");
const { notificationReply } = require("../controllers/messageController");
const { authenticateNotificationAction, issueNotificationCredential, refreshNotificationToken } = require("../controllers/userController");
const DeviceToken = require("../models/DeviceToken");
const Session = require("../models/Session");
const User = require("../models/User");
const { androidMessageData, ANDROID_PUSH_TTL } = require("../services/pushPayload");

function response() {
  return { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; return this; } };
}

test("notification read is bounded by the selected message and notifies other devices", async (t) => {
  const oldRoom = Room.findOne, oldFindOne = Message.findOne, oldFind = Message.find, oldUpdate = Message.updateMany;
  t.after(() => { Room.findOne = oldRoom; Message.findOne = oldFindOne; Message.find = oldFind; Message.updateMany = oldUpdate; });
  const user = new mongoose.Types.ObjectId(), sender = new mongoose.Types.ObjectId(), id = new mongoose.Types.ObjectId();
  const timestamp = new Date("2025-01-01T00:00:00Z");
  let query, update, events = [];
  let modifiedCount = 1;
  Room.findOne = async () => ({ members: [user], bannedMembers: [] });
  Message.findOne = () => ({ select() { return this; }, lean: async () => ({ _id: id, timestamp }) });
  Message.find = (value) => { query = value; return { select() { return this; }, lean: async () => [{ _id: id, userId: sender }] }; };
  Message.updateMany = async (filter, value) => { update = { filter, value }; return { modifiedCount }; };
  const io = { to: (target) => ({ emit: (name, payload) => events.push({ target, name, payload }) }) };
  const req = { params: { roomName: "room" }, body: { messageId: String(id) }, user: { _id: user }, app: { get: () => io } };
  const res = response();
  await markRoomRead(req, res);
  assert.equal(res.body.read, 1);
  assert.deepEqual(query.$or, [{ timestamp: { $lt: timestamp } }, { timestamp, _id: { $lte: id } }, { timestamp: null }]);
  assert.deepEqual(res.body.through, { id: String(id), timestamp: timestamp.getTime() });
  assert.deepEqual(update.filter._id.$in, [id]);
  assert.deepEqual(update.filter.readBy, { $ne: user });
  assert.deepEqual(update.filter.deleted, { $ne: true });
  assert.ok(events.some((event) => event.name === "messageRead"));
  assert.ok(events.some((event) => event.name === "roomRead" && event.payload.refresh));
  modifiedCount = 0;
  events = [];
  const concurrent = response();
  await markRoomRead(req, concurrent);
  assert.equal(concurrent.body.read, 0);
  assert.deepEqual(concurrent.body.through, res.body.through);
  assert.deepEqual(events, []);
  req.body.messageId = "bad";
  const invalid = response();
  await markRoomRead(req, invalid);
  assert.equal(invalid.statusCode, 400);
});

test("notification read rejects pending direct rooms and targets outside visible history", async (t) => {
  const id = new mongoose.Types.ObjectId();
  const account = new mongoose.Types.ObjectId();
  const cutoff = new Date("2025-01-01T00:00:00Z");
  const room = { members: [account], isDirect: true, requestStatus: "pending" };
  t.mock.method(Room, "findOne", async () => room);
  const find = t.mock.method(Message, "findOne", (query) => {
    assert.deepEqual(query._id, { $nin: [id], $eq: id });
    assert.deepEqual(query.timestamp, { $gt: cutoff });
    assert.deepEqual(query.deleted, { $ne: true });
    return { select() { return this; }, lean: async () => null };
  });
  const request = { user: { _id: account, hiddenMessages: [id], clearedRooms: [{ room: "room", clearedAt: cutoff }] },
    body: { messageId: String(id) }, params: { roomName: "room" }, app: { get: () => null } };
  const pending = response();
  await markRoomRead(request, pending);
  assert.equal(pending.statusCode, 403);
  assert.equal(find.mock.callCount(), 0);
  room.requestStatus = "accepted";
  const hidden = response();
  await markRoomRead(request, hidden);
  assert.equal(hidden.statusCode, 404);
});

test("private direct reads clear unread without a sender receipt, while group reads remain shared", async (t) => {
  const { markChatRead } = require("../services/chatRead");
  const user = new mongoose.Types.ObjectId(), sender = new mongoose.Types.ObjectId(), id = new mongoose.Types.ObjectId();
  let isDirect = true;
  t.mock.method(Room, "findOne", async () => ({ isDirect, members: [user, sender], requestStatus: "accepted" }));
  t.mock.method(Message, "find", (filter) => {
    assert.deepEqual(filter.privatelyReadBy, { $ne: user });
    return { select: () => ({ lean: async () => [{ _id: id, userId: sender }] }) };
  });
  const updates = [];
  t.mock.method(Message, "updateMany", async (_, update) => { updates.push(update.$addToSet); return { modifiedCount: 1 }; });
  const events = [];
  const io = { to: () => ({ emit: (event) => events.push(event) }) };
  const account = { _id: user, privacySettings: { readReceipts: false } };
  assert.equal((await markChatRead(account, "room", null, io)).read, 1);
  assert.deepEqual(updates[0], { privatelyReadBy: user, deliveredTo: user });
  assert.deepEqual(events, ["roomRead"]);
  isDirect = false;
  assert.equal((await markChatRead(account, "room", null, io)).read, 1);
  assert.deepEqual(updates[1], { readBy: user, deliveredTo: user });
  assert.deepEqual(events, ["roomRead", "messageRead", "roomRead"]);
});

test("Android push carries routing fields and generic text for every message", () => {
  const timestamp = new Date();
  const message = { _id: "a".repeat(24), timestamp, text: "private body", attachment: { name: "private file" } };
  for (const room of [{ isDirect: true }, { isPrivate: true }, { isPrivate: false }]) {
    assert.deepEqual(androidMessageData({ ...room, roomName: "route", displayName: "private title" }, message, "recipient"), {
      room: "route", kind: room.isDirect ? "direct" : "room", recipientId: "recipient",
      messageId: message._id, timestamp: String(timestamp.getTime()), title: "Whisper", body: "New message",
      senderId: "", senderName: "Whisper", senderAvatar: "", preview: "0",
    });
  }
  assert.equal(ANDROID_PUSH_TTL, 86400000);
});

test("notification reply retries reuse the existing message without broadcasting twice", async (t) => {
  const commands = require("../services/messageCommands");
  const user = new mongoose.Types.ObjectId();
  const previous = { userId: user, room: "room", text: "hello" };
  t.mock.method(commands, "executeMessageCommand", async (command, actor) => {
    assert.equal(command.id, "retry-id");
    assert.equal(command.replyTo, "a".repeat(24));
    assert.equal(actor, user);
    if (command.text !== previous.text) throw Object.assign(new Error("conflict"), { status: 409 });
    return { replay: true, message: previous };
  });
  let broadcasts = 0;
  const req = { body: { room: "room", text: "hello", clientMessageId: "retry-id", replyToId: "a".repeat(24) }, user: { _id: user }, app: { get: () => { broadcasts++; } } };
  const res = response();
  await notificationReply(req, res);
  assert.equal(res.body.message, previous);
  assert.equal(broadcasts, 0);
  req.body.text = "different";
  const conflict = response();
  await notificationReply(req, conflict);
  assert.equal(conflict.statusCode, 409);
});

test("notification credentials are scoped to an active device session", async (t) => {
  const oldDevice = DeviceToken.findOne, oldIssue = DeviceToken.findOneAndUpdate;
  const oldSession = Session.findOne, oldUser = User.findOne;
  t.after(() => { DeviceToken.findOne = oldDevice; DeviceToken.findOneAndUpdate = oldIssue; Session.findOne = oldSession; User.findOne = oldUser; });
  const user = { _id: new mongoose.Types.ObjectId() };
  const session = { _id: new mongoose.Types.ObjectId() };
  let hash, issuedQuery;
  DeviceToken.findOneAndUpdate = async (query, update) => {
    issuedQuery = query;
    hash = update.$set.notificationCredentialHash;
    return { userId: user._id, sessionId: session._id };
  };
  const issued = response();
  await issueNotificationCredential({ body: { token: "device" }, user, authSession: session }, issued);
  assert.match(issued.body.credential, /^wn_[a-f0-9]{64}$/);
  assert.equal(issuedQuery.platform, "android");
  assert.notEqual(hash, issued.body.credential);
  DeviceToken.findOne = async (query) => query.notificationCredentialHash === hash ? { userId: user._id, sessionId: session._id } : null;
  Session.findOne = async (query) => query.revokedAt === null ? session : null;
  User.findOne = async () => user;
  const req = { get: () => `Bearer ${issued.body.credential}` };
  let next = false;
  await authenticateNotificationAction(req, response(), () => { next = true; });
  assert.equal(next, true);
  Session.findOne = async () => null;
  const revoked = response();
  await authenticateNotificationAction(req, revoked, () => assert.fail("revoked session accepted"));
  assert.equal(revoked.statusCode, 401);
});

test("token rotation requires the same authenticated device and credential", async (t) => {
  const device = { _id: new mongoose.Types.ObjectId(), notificationCredentialHash: "current-hash" };
  const session = { _id: new mongoose.Types.ObjectId() };
  const nextToken = "f".repeat(64);
  let active = true;
  t.mock.method(DeviceToken, "updateOne", async (filter, update) => {
    assert.deepEqual(filter, { _id: device._id, notificationCredentialHash: "current-hash", sessionId: session._id });
    assert.deepEqual(update, { $set: { token: nextToken } });
    return { matchedCount: active ? 1 : 0 };
  });
  const request = { notificationDevice: device, authSession: session, body: { token: nextToken } };
  const updated = response();
  await refreshNotificationToken(request, updated);
  assert.equal(updated.body.success, true);
  active = false;
  const stale = response();
  await refreshNotificationToken(request, stale);
  assert.equal(stale.statusCode, 401);
});
