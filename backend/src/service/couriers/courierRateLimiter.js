// Contract: `acquire(keyHash)` resolves when a call may be made, or rejects with
// new customError("Courier rate limit reached locally", 503, "RATE_LIMITED_LOCAL")
// after waiting at most 2 s. One token bucket per key fingerprint lives in Redis, so
// every API and worker process shares the same per-provider cap (COURIER_STEADFAST_RPM_PER_KEY / COURIER_PATHAO_RPM_PER_KEY).
const { customError } = require("../../lib/CustomError");

const BUCKET_TTL_MS = 120000;
const MAX_WAIT_MS = 2000;
const WARN_EVERY_MS = 60000;

const rateLimitKey = (keyHash, provider = "steadfast") => `p:courier:${provider}:rl:${keyHash}`;

// Pathao publishes no limit; 60/min matches PTH-005 (about 1 min per 60 parcels).
const defaultRpm = (provider) =>
  provider === "pathao"
    ? Number(process.env.COURIER_PATHAO_RPM_PER_KEY) || 60
    : Number(process.env.COURIER_STEADFAST_RPM_PER_KEY) || 800;

// One round trip, atomic. Returns 0 when a token was taken, else the ms to wait.
const TAKE_TOKEN = `
local data = redis.call('HMGET', KEYS[1], 't', 'ts')
local capacity = tonumber(ARGV[1])
local refillPerMs = tonumber(ARGV[2])
local now = tonumber(ARGV[3])
local ttl = tonumber(ARGV[4])
local tokens = tonumber(data[1])
local ts = tonumber(data[2])
if tokens == nil or ts == nil then
  tokens = capacity
  ts = now
end
local refill = math.max(0, now - ts) * refillPerMs
tokens = math.min(capacity, tokens + refill)
if tokens >= 1 then
  redis.call('HSET', KEYS[1], 't', tokens - 1, 'ts', now)
  redis.call('PEXPIRE', KEYS[1], ttl)
  return 0
end
redis.call('HSET', KEYS[1], 't', tokens, 'ts', now)
redis.call('PEXPIRE', KEYS[1], ttl)
return math.ceil((1 - tokens) / refillPerMs)
`;

function createRateLimiter({
  provider = "steadfast",
  rpm = defaultRpm(provider),
  redis,
  now = () => Date.now(),
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
} = {}) {
  const capacity = Math.max(1, Math.ceil(rpm / 60));
  const refillPerMs = rpm / 60000;
  let lastWarnAt = null;

  // Resolved on first use so building a limiter opens no Redis connection.
  const client = () => redis || require("../../config/redis.config").cache;

  // A Redis outage fails every call open; warn once a minute, not once per call.
  const warnOutage = () => {
    const at = now();
    if (lastWarnAt !== null && at - lastWarnAt < WARN_EVERY_MS) return;
    lastWarnAt = at;
    console.warn("[Courier:rl] redis unavailable");
  };

  async function acquire(keyHash) {
    let waited = 0;
    for (;;) {
      let wait;
      try {
        wait = Number(
          await client().eval(TAKE_TOKEN, 1, rateLimitKey(keyHash, provider), capacity, refillPerMs, now(), BUCKET_TTL_MS),
        );
      } catch {
        warnOutage();
        return undefined;
      }
      // A reply that is not a number (a script bug, a proxy answering "nan") must not wedge the
      // loop in sleep(NaN): fail open like an outage, with one fixed line
      if (!Number.isFinite(wait)) {
        console.warn("[Courier:rate] bad limiter reply");
        return undefined;
      }
      if (wait <= 0) return undefined;
      if (waited + wait > MAX_WAIT_MS) {
        throw new customError("Courier rate limit reached locally", 503, "RATE_LIMITED_LOCAL");
      }
      await sleep(wait);
      waited += wait;
    }
  }

  return { rpm, capacity, acquire };
}

module.exports = { createRateLimiter, rateLimitKey, MAX_WAIT_MS, BUCKET_TTL_MS };
