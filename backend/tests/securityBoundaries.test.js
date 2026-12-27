const { test } = require("node:test");
const assert = require("node:assert/strict");
const dns = require("node:dns/promises");
const http = require("node:http");
const { EventEmitter } = require("node:events");
const { Readable } = require("node:stream");
const User = require("../models/User");
const Room = require("../models/Room");
const Session = require("../models/Session");
const { presencePeers } = require("../services/presenceAccess");
const { canReadRoom } = require("../services/roomPermissions");
const { getSession } = require("../controllers/userController");
const { logError } = require("../services/safeLog");
const { previewLink } = require("../controllers/linkPreviewController");

const actor = "a".repeat(24);
const peer = "b".repeat(24);
const blocked = "c".repeat(24);
const unrelated = "d".repeat(24);
const banned = "e".repeat(24);
const blockingViewer = "f".repeat(24);
const lean = (rows) => ({ select: () => ({ lean: async () => rows }) });

test("presence exposes only requested, accepted and mutually unblocked direct contacts", async (t) => {
  const rooms = [
    { members: [actor, peer] }, { members: [actor, blocked] }, { members: [actor, banned], bannedMembers: [banned] },
    { members: [actor, blockingViewer] },
  ];
  const lookup = t.mock.method(Room, "find", () => lean(rooms));
  t.mock.method(User, "findOne", () => lean({ blockedUsers: [blocked] }));
  const users = t.mock.method(User, "find", () => lean([{ _id: peer }]));
  assert.deepEqual(await presencePeers(actor, [peer, unrelated, blocked, banned, blockingViewer]), [peer]);
  assert.equal(lookup.mock.calls[0].arguments[0].isDirect, true);
  assert.deepEqual(lookup.mock.calls[0].arguments[0].requestStatus.$nin, ["pending", "declined", "cancelled"]);
  assert.deepEqual(users.mock.calls[0].arguments[0], {
    _id: { $in: [peer, blockingViewer] }, isDeleted: { $ne: true }, blockedUsers: { $ne: actor },
  });
});

test("content access rejects banned viewers, nonmembers, and pending direct requests", () => {
  const room = { members: [actor, peer], isDirect: true };
  assert.equal(canReadRoom(room, actor), true);
  assert.equal(canReadRoom(room, unrelated), false);
  assert.equal(canReadRoom({ ...room, bannedMembers: [actor] }, actor), false);
  for (const requestStatus of ["pending", "declined", "cancelled"])
    assert.equal(canReadRoom({ ...room, requestStatus }, actor), false);
});

test("invalid handshake tokens never trigger a storage lookup and logs omit exception contents", async (t) => {
  const sessionLookup = t.mock.method(Session, "findOne", () => { throw new Error("Unexpected lookup"); });
  for (const token of [null, {}, ["text"], " whitespace ", "a".repeat(8193), "wn_" + "a".repeat(64), "fixture..signature"])
    assert.equal(await getSession(token), null);
  assert.equal(sessionLookup.mock.callCount(), 0);
  const consoleError = t.mock.method(console, "error", () => {});
  logError("Fixture operation", Object.assign(new Error("fixture-private-body"), { code: "fixture-private-code" }));
  assert.deepEqual(consoleError.mock.calls[0].arguments, ["Fixture operation", { type: "Error" }]);
});

test("an unknown legacy session returns unauthorized without the Firebase verifier", async (t) => {
  const lookup = t.mock.method(Session, "findOne", async () => null);
  assert.equal(await getSession("a".repeat(64)), null);
  assert.equal(lookup.mock.callCount(), 1);
});

test("public preview requests reuse the validated DNS result and isolate cached responses by viewer", async (t) => {
  const dnsCalls = t.mock.method(dns, "lookup", async () => [{ address: "93.184.216.34", family: 4 }]);
  const transport = t.mock.method(http, "get", (url, options, handler) => {
    assert.equal(url.hostname, "preview.example");
    options.lookup(url.hostname, { all: false }, (error, result, family) => {
      assert.ifError(error);
      assert.equal(result, "93.184.216.34");
      assert.equal(family, 4);
    });
    const response = Readable.from([Buffer.from("<title>Public fixture</title>")]);
    response.statusCode = 200;
    response.headers = { "content-type": "text/html" };
    queueMicrotask(() => handler(response));
    return new EventEmitter();
  });
  const preview = (user) => previewLink({ user: { _id: user }, body: { url: "http://preview.example/" } }, { json: (data) => data });
  const [first, second] = await Promise.all([preview(actor), preview(actor)]);
  assert.equal(first.title, "Public fixture");
  assert.deepEqual(first, second);
  assert.equal(transport.mock.callCount(), 1);
  await preview(peer);
  assert.equal(dnsCalls.mock.callCount(), 2);
  assert.equal(transport.mock.callCount(), 2);
});
