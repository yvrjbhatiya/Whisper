const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { createServer } = require("node:net");
const { setTimeout: wait } = require("node:timers/promises");
const { startRedis, roomActivity, watchRooms, invalidateRoom, run } = require("../services/redisRuntime");
const { rateLimiter, presence, currentPresence, typing, currentTypists } = require("../services/redisEphemeral");
const { getProfiles } = require("../controllers/userController");
const User = require("../models/User");

class Fixture extends EventEmitter {
  values = new Map();
  expiring = new Map();
  failed = false;
  time = 0;
  async connect() {
    this.isOpen = this.isReady = true;
    this.emit("ready");
  }
  destroy() { this.isOpen = this.isReady = false; }
  withCommandOptions({ abortSignal }) {
    assert.equal(typeof abortSignal.addEventListener, "function");
    if (this.failed) throw new Error("Redis unavailable");
    return this;
  }
  async get(key) { return this.values.get(key) ?? null; }
  async mGet(keys) { return Promise.all(keys.map((key) => this.get(key))); }
  async set(key, value, { EX }) {
    assert.ok((EX >= 8 && EX <= 10) || (EX >= 60 && EX <= 70));
    this.values.set(key, value);
  }
  async eval(script, { keys: [key], arguments: args }) {
    if (script.includes("INCR")) {
      const count = (this.values.get(key) || 0) + 1;
      this.values.set(key, count);
      return [count, Number(args[0])];
    }
    if (!this.expiring.has(key)) this.expiring.set(key, new Map());
    const rows = this.expiring.get(key);
    for (const [member, expiry] of rows) if (expiry <= this.time) rows.delete(member);
    if (script.includes("ZRANGEBYSCORE")) return [...rows.keys()].slice(0, Number(args[0]));
    const before = rows.size;
    if (Number(args[1])) rows.set(args[0], this.time + Number(args[1]));
    else rows.delete(args[0]);
    return [before, rows.size];
  }
}

test("Redis caches scoped room activity and degrades to Mongo and bounded local limits", async (t) => {
  const redis = new Fixture();
  const previousUrl = process.env.REDIS_URL;
  const previousAdapter = process.env.SOCKET_IO_REDIS_ADAPTER;
  process.env.REDIS_URL = "redis://localhost:6379";
  delete process.env.SOCKET_IO_REDIS_ADAPTER;
  const stop = await startRedis({}, () => redis);
  t.after(() => {
    stop();
    watchRooms(false);
    if (previousUrl === undefined) delete process.env.REDIS_URL;
    else process.env.REDIS_URL = previousUrl;
    if (previousAdapter !== undefined) process.env.SOCKET_IO_REDIS_ADAPTER = previousAdapter;
  });
  watchRooms(true);
  const alice = { _id: "alice" };
  const bob = { _id: "bob" };
  const rooms = [{ _id: "id", roomName: "test", isDirect: true }];
  let reads = 0;
  const load = async () => ({ unread: ++reads });
  assert.deepEqual(await Promise.all([roomActivity(alice, rooms, load), roomActivity(alice, rooms, load)]),
    [{ unread: 1 }, { unread: 1 }]);
  assert.deepEqual(await roomActivity(bob, rooms, load), { unread: 2 });
  assert.deepEqual(await roomActivity({ ...alice, hiddenMessages: ["secret"] }, rooms, load), { unread: 3 });
  invalidateRoom("other");
  assert.deepEqual(await roomActivity(alice, rooms, load), { unread: 1 });
  invalidateRoom("test");
  assert.deepEqual(await roomActivity(alice, rooms, load), { unread: 4 });

  assert.deepEqual(await presence("alice", "one", true), [0, 1]);
  assert.deepEqual(await presence("alice", "two", true), [1, 2]);
  assert.deepEqual(await presence("alice", "one", false), [2, 1]);
  assert.deepEqual(await currentPresence(["alice", "bob"]), [["alice", true], ["bob", false]]);
  const indicator = { room: "test", userId: "alice", source: "two" };
  await typing("test", indicator, true);
  assert.deepEqual((await currentTypists("test")).map(JSON.parse), [indicator]);
  assert.deepEqual(await currentTypists("private"), []);
  redis.time = 45001;
  assert.deepEqual(await currentTypists("test"), []);
  assert.deepEqual(await currentPresence(["alice"]), [["alice", false]]);

  const limit = rateLimiter("test", 1);
  const checkLimit = async (id) => {
    const response = { set() {}, status(code) { this.code = code; return this; }, json() {} };
    await limit({ user: { _id: id } }, response, () => { response.code = 200; });
    return response.code;
  };
  assert.equal(await checkLimit("alice"), 200);
  assert.equal(await checkLimit("alice"), 429);
  assert.equal(await checkLimit("bob"), 200);
  redis.failed = true;
  assert.equal(await run((client) => client.get("fail")), undefined);
  assert.deepEqual(await roomActivity(alice, rooms, load), { unread: 5 });
  assert.equal(await checkLimit("alice"), 200);
  assert.equal(await checkLimit("alice"), 429);
  redis.failed = false;
  redis.emit("ready");
  assert.deepEqual(await roomActivity(alice, rooms, load), { unread: 6 });

  const peer = "abcdef1234567890abcdef12";
  let user = { _id: peer, username: "peer", bio: "public", updatedAt: new Date(), privacySettings: {} };
  let fullReads = 0;
  t.mock.method(User, "find", () => ({
    select(projection) {
      return { lean: async () => {
        if (projection.startsWith("username")) fullReads++;
        return user.isDeleted ? [] : [user];
      } };
    },
  }));
  const readProfile = async (viewer) => {
    let result;
    await getProfiles({ user: { _id: viewer }, query: { ids: peer } }, { json(data) { result = data.profiles; } });
    return result;
  };
  assert.equal((await readProfile("alice"))[0].bio, "public");
  assert.equal((await readProfile("bob"))[0].bio, "public");
  assert.equal(fullReads, 1);
  user = { ...user, bio: "private", privacySettings: { bio: "nobody" } };
  assert.equal((await readProfile("bob"))[0].bio, "");
  assert.equal((await readProfile(peer))[0].bio, "private");
  user = { ...user, isDeleted: true };
  assert.deepEqual(await readProfile("alice"), []);
});

test("the real Redis client times out a stalled command and opens the fallback circuit", async (t) => {
  const peers = new Set();
  const server = createServer((peer) => {
    peers.add(peer);
    peer.on("close", () => peers.delete(peer));
    peer.on("data", (bytes) => {
      const metadataCommands = bytes.toString().match(/SETINFO/gi) || [];
      for (const command of metadataCommands) peer.write("+OK\r\n");
    });
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const previous = process.env.REDIS_URL;
  process.env.REDIS_URL = `redis://127.0.0.1:${server.address().port}`;
  const stop = await startRedis({});
  t.after(() => {
    stop();
    for (const peer of peers) peer.destroy();
    server.close();
    if (previous === undefined) delete process.env.REDIS_URL;
    else process.env.REDIS_URL = previous;
  });
  const { available } = require("../services/redisRuntime");
  for (let attempt = 0; attempt < 50 && !available(); attempt++) await wait(20);
  assert.equal(available(), true);
  assert.equal(await run((client) => client.get("stalled")), undefined);
  assert.equal(available(), false);
  assert.equal(await run(() => assert.fail("An open circuit ran a command")), undefined);
});
