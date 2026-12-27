const { test } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const { readBatch, encodeCursor, decodeCursor, changeTouches, canReadRoom, lostHistory, synchronize } = require("../services/chatSync");
const Room = require("../models/Room");
const User = require("../models/User");
const Message = require("../models/Message");

const account = new mongoose.Types.ObjectId();
const peer = new mongoose.Types.ObjectId();
const token = (suffix) => ({ _data: `8200${suffix}` });
const events = (collection, operationType, id, room) => ({
  _id: token("02"), ns: { coll: collection }, operationType, documentKey: { _id: id },
  ...(room && { fullDocument: { room } }), fields: [],
});

function fakeDatabase(batches, { onWatch = () => {} } = {}) {
  return {
    watch(pipeline, options) {
      onWatch(pipeline, options);
      const steps = batches.shift();
      return {
        resumeToken: options.resumeAfter,
        async tryNext() {
          const step = steps.shift();
          if (step instanceof Error) throw step;
          if (step?.watermark) this.resumeToken = step.watermark;
          return step?.event || null;
        },
        async close() {},
      };
    },
  };
}

test("opaque checkpoints are account-bound and batch reads advance across gaps and empty windows", async () => {
  const start = token("01");
  const change = events("messages", "insert", new mongoose.Types.ObjectId(), "room");
  const boundary = token("03");
  const cursor = encodeCursor(account, start);
  assert.deepEqual(decodeCursor(account, cursor), start);
  assert.equal(decodeCursor(peer, cursor), null);
  assert.equal(decodeCursor(account, "malformed"), null);
  const db = fakeDatabase([[{ event: change }, { watermark: boundary }], [{ watermark: token("04") }]]);
  assert.deepEqual(await readBatch(db, start), { events: [change], token: boundary });
  assert.deepEqual(await readBatch(db, boundary), { events: [], token: token("04") });
  const burst = Array.from({ length: 100 }, () => ({ event: change }));
  const page = await readBatch(fakeDatabase([burst]), start);
  assert.equal(page.events.length, 100);
  assert.equal(page.more, true);
  assert.deepEqual(page.token, change._id);
});

test("change classification and room access preserve request, membership and hidden-history boundaries", () => {
  const fields = new Set(["clearedRooms"]);
  assert.equal(changeTouches({ operationType: "update", fields: ["clearedRooms.0.hidden"] }, fields), true);
  assert.equal(changeTouches({ operationType: "update", fields: ["lastSeen", "updatedAt"] }, fields), false);
  assert.equal(canReadRoom({ members: [peer] }, String(account)), false);
  assert.equal(canReadRoom({ members: [account], bannedMembers: [account] }, String(account)), false);
  assert.equal(canReadRoom({ members: [account], isDirect: true, requestStatus: "pending" }, String(account)), false);
  assert.equal(canReadRoom({ members: [account], isDirect: true }, String(account)), true);
  assert.equal(lostHistory([events("messages", "delete", peer)]), true);
  assert.equal(lostHistory([events("messages", "update", peer)]), false);
});

function lean(value) {
  return { select() { return this; }, populate() { return this; }, sort() { return this; }, readConcern() { return this; }, lean: async () => value };
}

function response() {
  return {
    code: 200, body: null,
    status(code) { this.code = code; return this; },
    set() {},
    json(body) { this.body = body; },
  };
}

test("delta returns canonical edits and receipts only for current members, with scoped summaries", async (t) => {
  const allowed = { _id: new mongoose.Types.ObjectId(), roomName: "allowed", members: [account, peer], isDirect: true };
  const privateRoom = { _id: new mongoose.Types.ObjectId(), roomName: "private", members: [peer], isDirect: true };
  const now = new Date();
  const message = { _id: new mongoose.Types.ObjectId(), room: allowed.roomName, userId: peer, timestamp: now, text: "Edited", edited: true, __v: 2, readBy: [account] };
  const hidden = { _id: new mongoose.Types.ObjectId(), room: allowed.roomName, userId: peer, timestamp: now, text: "Hidden", attachment: { id: peer } };
  const secret = { _id: new mongoose.Types.ObjectId(), room: privateRoom.roomName, userId: peer, text: "Secret" };
  const db = fakeDatabase([[
    ...[message, hidden, secret].map((row) => ({ event: events("messages", "update", row._id, row.room) })),
    { watermark: token("03") },
  ]]);
  t.mock.method(Room, "find", (filter) => {
    assert.deepEqual(filter.roomName.$in.sort(), ["allowed", "private"]);
    return lean([allowed]);
  });
  t.mock.method(Room, "aggregate", () => ({ readConcern: async () => [{ _id: "allowed", message }] }));
  t.mock.method(Message, "find", (filter) => {
    assert.deepEqual(filter.room.$in, ["allowed"]);
    assert.deepEqual(filter._id.$in.sort(), [String(message._id), String(hidden._id)].sort());
    return lean([message, hidden]);
  });
  t.mock.method(Message, "aggregate", () => ({ readConcern: async () => [{ _id: "allowed", count: 3 }] }));
  t.mock.method(User, "find", () => lean([{ _id: peer, username: "peer", avatar: "private avatar", privacySettings: { avatar: "nobody" } }]));
  const previous = mongoose.connection.db;
  mongoose.connection.db = db;
  t.after(() => { mongoose.connection.db = previous; });
  const res = response();
  await synchronize({ user: { _id: account, username: "test", hiddenMessages: [hidden._id] }, body: { cursor: encodeCursor(account, token("01")) } }, res);
  assert.equal(res.code, 200);
  assert.deepEqual(res.body.messages[0], { message, append: false });
  assert.equal(res.body.messages[1].message.deleted, true);
  assert.equal(res.body.messages[1].message.attachment, undefined);
  assert.equal(JSON.stringify(res.body).includes("Secret"), false);
  assert.equal(res.body.rooms[0].unreadCount, 3);
  assert.equal(res.body.rooms[0].peerAvatar, "");
  assert.equal(res.body.replaceRooms, false);
});

test("oplog expiration requests a snapshot, which captures its boundary before reading data", async (t) => {
  const order = [];
  const expired = Object.assign(new Error("history lost"), { code: 286 });
  const db = fakeDatabase([[expired], [{ watermark: token("09") }]], { onWatch: () => order.push("watch") });
  t.mock.method(User, "findOne", () => { order.push("account"); return lean({ _id: account, username: "alice" }); });
  t.mock.method(Room, "find", () => {
    const query = lean([]);
    query.then = (resolve, reject) => Promise.resolve([]).then(resolve, reject);
    return query;
  });
  const previous = mongoose.connection.db;
  mongoose.connection.db = db;
  t.after(() => { mongoose.connection.db = previous; });
  const old = response();
  await synchronize({ user: { _id: account }, body: { cursor: encodeCursor(account, token("01")) } }, old);
  assert.equal(old.code, 409);
  const rebuilt = response();
  await synchronize({ user: { _id: account }, body: { cursor: null } }, rebuilt);
  assert.equal(rebuilt.body.reset, true);
  assert.deepEqual(decodeCursor(account, rebuilt.body.cursor), token("09"));
  assert.deepEqual(order, ["watch", "watch", "account"]);
});
