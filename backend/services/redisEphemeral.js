const { key, run } = require("./redisRuntime");

const TOUCH = `
local now = redis.call('TIME')
local ms = now[1] * 1000 + math.floor(now[2] / 1000)
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', ms)
local before = redis.call('ZCARD', KEYS[1])
if ARGV[2] == '0' then
  redis.call('ZREM', KEYS[1], ARGV[1])
else
  redis.call('ZADD', KEYS[1], ms + tonumber(ARGV[2]), ARGV[1])
  redis.call('PEXPIRE', KEYS[1], ARGV[2])
end
return {before, redis.call('ZCARD', KEYS[1])}
`;
const ACTIVE = `
local now = redis.call('TIME')
local ms = now[1] * 1000 + math.floor(now[2] / 1000)
return redis.call('ZRANGEBYSCORE', KEYS[1], '(' .. ms, '+inf', 'LIMIT', 0, tonumber(ARGV[1]))
`;

function touch(name, member, ttl) {
  return run((client) => client.eval(TOUCH, { keys: [name], arguments: [member, String(ttl)] }));
}

function active(client, name, limit) {
  return client.eval(ACTIVE, { keys: [name], arguments: [String(limit)] });
}

const presence = (account, socket, connected) => touch(key("presence", account), socket, connected ? 45000 : 0);
const typing = (room, indicator, enabled) => touch(key("typing", room), JSON.stringify(indicator), enabled ? 4000 : 0);
const currentTypists = (room) => run((client) => active(client, key("typing", room), 40));
async function currentPresence(accounts) {
  return run((client) => Promise.all(accounts.map(async (account) =>
    [account, (await active(client, key("presence", account), 1)).length > 0])));
}

const INCREMENT = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
return {count, redis.call('PTTL', KEYS[1])}
`;

function rateLimiter(scope, limit, windowMs = 60000) {
  const fallback = new Map();
  return async (req, res, next) => {
    const subject = String(req.user?._id || req.ip);
    const result = await run((client) => client.eval(INCREMENT, {
      keys: [key("limit", scope, req.user ? "account" : "ip", subject)], arguments: [String(windowMs)],
    }));
    let count, remaining;
    if (result) [count, remaining] = result;
    else {
      const now = Date.now();
      if (fallback.size >= 2048 && !fallback.has(subject)) {
        for (const [id, entry] of fallback) if (entry.until <= now) fallback.delete(id);
        if (fallback.size >= 2048) {
          res.set("Retry-After", String(Math.ceil(windowMs / 1000)));
          return res.status(429).json({ error: "Too many requests. Please try again shortly." });
        }
      }
      let entry = fallback.get(subject);
      if (!entry || entry.until <= now) fallback.set(subject, entry = { count: 0, until: now + windowMs });
      count = ++entry.count;
      remaining = entry.until - now;
    }
    if (count <= limit) return next();
    res.set("Retry-After", String(Math.max(1, Math.ceil(remaining / 1000))));
    return res.status(429).json({ error: "Too many requests. Please try again shortly." });
  };
}

module.exports = { presence, currentPresence, typing, currentTypists, rateLimiter };
