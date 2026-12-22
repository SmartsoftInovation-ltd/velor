// Contract: `acquire(keyHash)` resolves when a call may be made, or rejects with
// new customError("Courier rate limit reached locally", 503, "RATE_LIMITED_LOCAL")
// after waiting at most 2 s. Sprint 1 stub: it always resolves. The real Redis
// token bucket (`p:courier:steadfast:rl:<keyHash>`) comes in a later sprint.

function createRateLimiter({ rpm = Number(process.env.COURIER_STEADFAST_RPM_PER_KEY) || 800 } = {}) {
  return { rpm, acquire: async () => undefined };
}

module.exports = { createRateLimiter };
