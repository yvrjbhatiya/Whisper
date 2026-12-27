const { randomUUID, createHash } = require("node:crypto");

const keyPrefix = process.env.REDIS_KEY_PREFIX || "whisper";
const key = (...parts) => [keyPrefix, "v1", ...parts.map((part) => encodeURIComponent(String(part)))].join(":");
const digest = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
let redis;
let cooldown = 0;
let reconnectTimer;
let epoch = randomUUID();
let trackingRooms = false;
const roomVersions = new Map();
const inFlight = new Map();

function invalidateRoom(room) {
  if (!room || roomVersions.size >= 4096) {
    epoch = randomUUID();
    roomVersions.clear();
  }
  if (room) roomVersions.set(room, randomUUID());
}

function watchRooms(active) {
  trackingRooms = active;
  invalidateRoom();
}

async function startRedis(io, createClient = require("redis").createClient) {
  const url = process.env.REDIS_URL;
  if (!url) return;
  const options = (endpoint) => ({
    url: endpoint, disableOfflineQueue: true, commandsQueueMaxLength: 2048,
    socket: { connectTimeout: 1500 },
  });
  const connections = [];
  const stop = () => {
    clearTimeout(reconnectTimer);
    for (const connection of connections) if (connection.isOpen) connection.destroy();
  };
  const open = (endpoint) => {
    const connection = createClient(options(endpoint));
    connections.push(connection);
    connection.on("error", () => {});
    return connection;
  };
  try {
    redis = open(url);
    redis.on("error", () => {
      if (Date.now() >= cooldown) console.warn("Redis unavailable. Using local fallback.");
      cooldown = Date.now() + 1000;
    });
    redis.on("ready", () => { cooldown = 0; invalidateRoom(); });
    void redis.connect().catch(() => {});
    if (process.env.SOCKET_IO_REDIS_ADAPTER === "true") {
      const { createAdapter } = require("@socket.io/redis-adapter");
      const endpoint = process.env.SOCKET_IO_REDIS_URL || url;
      const pub = open(endpoint);
      const sub = open(endpoint);
      let timer;
      try {
        await Promise.race([
          Promise.all([pub.connect(), sub.connect()]),
          new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("Adapter timeout")), 2000); }),
        ]);
        io.adapter(createAdapter(pub, sub, { key: key("socket"), requestsTimeout: 1500 }));
      } catch {
        for (const connection of [pub, sub]) if (connection.isOpen) connection.destroy();
        console.warn("Socket.IO Redis adapter unavailable. Restart to retry adapter setup.");
      } finally { clearTimeout(timer); }
    }
  } catch {
    console.warn("Redis setup failed. Check Redis configuration.");
  }
  return stop;
}

async function run(operation) {
  if (!redis?.isReady || Date.now() < cooldown) return undefined;
  const connection = redis;
  const controller = new AbortController();
  let timer;
  let timedOut = false;
  try {
    return await Promise.race([
      operation(connection.withCommandOptions({ abortSignal: controller.signal })),
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          timedOut = true;
          controller.abort();
          reject(new Error("Redis command deadline exceeded"));
        }, 100);
      }),
    ]);
  } catch {
    cooldown = Date.now() + 1000;
    if (timedOut && connection.isOpen) {
      connection.destroy();
      reconnectTimer = setTimeout(() => {
        if (!connection.isOpen) void connection.connect().catch(() => {});
      }, 1000).unref();
    }
    return undefined;
  } finally { clearTimeout(timer); }
}

async function remember(cacheKey, seconds, load) {
  const cached = await run((client) => client.get(cacheKey));
  if (cached) {
    try { return JSON.parse(cached); } catch {}
  }
  if (!inFlight.has(cacheKey)) {
    const pending = Promise.resolve().then(load).then(async (value) => {
      if (cached !== undefined) await run((client) => client.set(cacheKey, JSON.stringify(value), {
        EX: seconds + Math.floor(Math.random() * 3),
      }));
      return value;
    }).finally(() => inFlight.delete(cacheKey));
    inFlight.set(cacheKey, pending);
  }
  return inFlight.get(cacheKey);
}

async function roomActivity(user, rooms, load) {
  if (!trackingRooms || !redis?.isReady || Date.now() < cooldown || !rooms.length) return load();
  const identity = () => key("inbox", epoch, user._id, digest([
    rooms.map((room) => [String(room._id), room.isDirect, roomVersions.get(room.roomName)]),
    user.hiddenMessages || [], user.clearedRooms || [],
  ]));
  const cacheKey = identity();
  const activity = await remember(cacheKey, 8, load);
  return identity() === cacheKey ? activity : load();
}

const available = () => Boolean(redis?.isReady && Date.now() >= cooldown);
module.exports = { startRedis, run, available, key, digest, roomActivity, watchRooms, invalidateRoom };
