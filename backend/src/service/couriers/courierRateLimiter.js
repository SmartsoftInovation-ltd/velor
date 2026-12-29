// Contract: `acquire(keyHash)` resolves when a call may be made, or rejects with
// new customError("Courier rate limit reached locally", 503, "RATE_LIMITED_LOCAL")
// after waiting at most 2 s. One token bucket per key fingerprint lives in Redis, so
// every API and worker process shares the same per-provider cap (COURIER_STEADFAST_RPM_PER_KEY / COURIER_PATHAO_RPM_PER_KEY).
//
// `acquire(keyHash, { background: true })` is for work nobody is waiting on (a bulk chunk, review
// H1): it may wait up to BACKGROUND_MAX_WAIT_MS, and it yields to staff. A foreground call that has
// to wait raises a short flag in Redis; while the flag is up a background call takes no token, so a
// single booking or a quote made during a bulk gets the next token instead of a 503.
const { customError } = require("../../lib/CustomError");

const BUCKET_TTL_MS = 120000;
const MAX_WAIT_MS = 2000;
const BACKGROUND_MAX_WAIT_MS = 30000;
// How long a waiting foreground call keeps background calls back: its own longest wait plus a margin
const FOREGROUND_HOLD_MS = MAX_WAIT_MS + 500;
const WARN_EVERY_MS = 60000;

const rateLimitKey = (keyHash, provider = "steadfast") => `p:courier:${provider}:rl:${keyHash}`;
const foregroundKey = (keyHash, provider = "steadfast") => `${rateLimitKey(keyHash, provider)}:fg`;

// Pathao publishes no limit; 60/min matches PTH-005 (about 1 min per 60 parcels).
const defaultRpm = (provider) =>
  provider === "pathao"
    ? Number(process.env.COURIER_PATHAO_RPM_PER_KEY) || 60
    : Number(process.env.COURIER_STEADFAST_RPM_PER_KEY) || 800;

// One round trip, atomic. Returns 0 when a token was taken, else the ms to wait.
// KEYS[2] is the foreground flag; ARGV[5] is "bg" for a background call, ARGV[6] the flag's life,
// ARGV[7] the ms the caller may still wait.
const TAKE_TOKEN = `
local data = redis.call('HMGET', KEYS[1], 't', 'ts')
local capacity = tonumber(ARGV[1])
local refillPerMs = tonumber(ARGV[2])
local now = tonumber(ARGV[3])
local ttl = tonumber(ARGV[4])
local background = ARGV[5] == 'bg'
local hold = tonumber(ARGV[6])
local tokens = tonumber(data[1])
local ts = tonumber(data[2])
if tokens == nil or ts == nil then
  tokens = capacity
  ts = now
end
local refill = math.max(0, now - ts) * refillPerMs
tokens = math.min(capacity, tokens + refill)
if background then
  local held = redis.call('PTTL', KEYS[2])
  if held > 0 then
    redis.call('HSET', KEYS[1], 't', tokens, 'ts', now)
    redis.call('PEXPIRE', KEYS[1], ttl)
    return math.max(held, math.ceil(math.max(0, 1 - tokens) / refillPerMs), 1)
  end
end
if tokens >= 1 then
  redis.call('HSET', KEYS[1], 't', tokens - 1, 'ts', now)
  redis.call('PEXPIRE', KEYS[1], ttl)
  return 0
end
redis.call('HSET', KEYS[1], 't', tokens, 'ts', now)
redis.call('PEXPIRE', KEYS[1], ttl)
local wait = math.ceil((1 - tokens) / refillPerMs)
-- Only a foreground call that will really wait (ARGV[7]: what is left of its budget) holds others back
if not background and wait <= tonumber(ARGV[7]) then
  redis.call('SET', KEYS[2], '1', 'PX', hold)
end
return wait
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

  async function acquire(keyHash, { background = false } = {}) {
    const maxWait = background ? BACKGROUND_MAX_WAIT_MS : MAX_WAIT_MS;
    let waited = 0;
    for (;;) {
      let wait;
      try {
        wait = Number(
          await client().eval(
            TAKE_TOKEN,
            2,
            rateLimitKey(keyHash, provider),
            foregroundKey(keyHash, provider),
            capacity,
            refillPerMs,
            now(),
            BUCKET_TTL_MS,
            background ? "bg" : "fg",
            FOREGROUND_HOLD_MS,
            maxWait - waited,
          ),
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
      if (waited + wait > maxWait) {
        throw new customError("Courier rate limit reached locally", 503, "RATE_LIMITED_LOCAL");
      }
      await sleep(wait);
      waited += wait;
    }
  }

  return { rpm, capacity, acquire };
}

module.exports = {
  createRateLimiter, rateLimitKey, foregroundKey, MAX_WAIT_MS, BACKGROUND_MAX_WAIT_MS, FOREGROUND_HOLD_MS, BUCKET_TTL_MS,
};
