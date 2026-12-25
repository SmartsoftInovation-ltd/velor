// An express-rate-limit (v8) store on Redis, so a limit holds across every API replica.
//
// Counting and the expiry are one Lua script: a key that expired between an INCR and a separate
// expiry call would come back without a TTL and block its caller for good (F12). Any Redis
// trouble lets the request through (fail open): the limiter guards against floods, it must never
// take a working endpoint down with it. A Redis that is not ready is not asked at all, since the
// ioredis offline queue would hold the request for the whole reconnect (10-20 s).
const REDIS_TIMEOUT_MS = 250;
const WARN_EVERY_MS = 60000;

// INCR; give the key the window as its expiry if it has none (new, or left without one); return
// the count and the time left
const INCREMENT = `
local hits = redis.call('INCR', KEYS[1])
local ttl = redis.call('PTTL', KEYS[1])
if ttl < 0 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
  ttl = tonumber(ARGV[1])
end
return {hits, ttl}
`;

// DECR only a key that still exists: a decrement that lands after the window expired must not
// create a key (at -1, without a TTL)
const DECREMENT = `
if redis.call('EXISTS', KEYS[1]) == 1 then
  return redis.call('DECR', KEYS[1])
end
return 0
`;

// Resolves with the command's answer, or rejects after `ms` (the timer never keeps the process up)
const withTimeout = (promise, ms = REDIS_TIMEOUT_MS) => {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("timeout")), ms);
      timer.unref();
    }),
  ]).finally(() => clearTimeout(timer));
};

const isReady = (client) => client?.status === "ready";

class RedisRateStore {
  constructor({ prefix, client = null, now = Date.now } = {}) {
    this.prefix = prefix;
    this.localKeys = false;
    this.windowMs = 60000;
    this.injectedClient = client;
    this.now = now;
    this.lastWarnAt = -Infinity;
  }

  // The app's cache client, loaded on first use so requiring the limiters opens no connection
  get client() {
    return this.injectedClient || require("../config/redis.config").cache;
  }

  init(options) {
    if (options?.windowMs) this.windowMs = options.windowMs;
  }

  warn() {
    const at = this.now();
    if (at - this.lastWarnAt < WARN_EVERY_MS) return;
    this.lastWarnAt = at;
    console.warn("[RateLimit:redis] unavailable");
  }

  async increment(key) {
    try {
      const client = this.client;
      if (!isReady(client)) throw new Error("not ready");
      const [hits, ttl] = await withTimeout(client.eval(INCREMENT, 1, `${this.prefix}${key}`, this.windowMs));
      return { totalHits: Number(hits), resetTime: new Date(Date.now() + Number(ttl)) };
    } catch {
      this.warn();
      return { totalHits: 0, resetTime: undefined };
    }
  }

  async decrement(key) {
    try {
      if (isReady(this.client)) await withTimeout(this.client.eval(DECREMENT, 1, `${this.prefix}${key}`));
    } catch {
      // best effort: a missed decrement only makes the limit a little stricter
    }
  }

  async resetKey(key) {
    try {
      if (isReady(this.client)) await withTimeout(this.client.del(`${this.prefix}${key}`));
    } catch {
      // best effort
    }
  }
}

module.exports = { RedisRateStore, withTimeout, isReady, REDIS_TIMEOUT_MS };
