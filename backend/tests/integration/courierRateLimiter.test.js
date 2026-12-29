const { createRateLimiter, rateLimitKey } = require("../../src/service/couriers/courierRateLimiter");
const { testRedis, closeRedis } = require("../helpers/redis");

// A test clock: `sleep` records the wait and moves time forward by it.
function clock(start = 1_000_000) {
  const state = { t: start, sleeps: [] };
  return {
    state,
    now: () => state.t,
    sleep: async (ms) => {
      state.sleeps.push(ms);
      state.t += ms;
    },
  };
}

describe("courierRateLimiter (Redis token bucket)", () => {
  let redis;
  beforeAll(() => {
    redis = testRedis();
  });
  beforeEach(() => redis.flushdb());
  afterAll(closeRedis);

  it("1. the first call resolves at once and writes a bucket with a TTL", async () => {
    const c = clock();
    const rl = createRateLimiter({ rpm: 60, redis, now: c.now, sleep: c.sleep });
    await expect(rl.acquire("aaaa")).resolves.toBeUndefined();
    expect(c.state.sleeps).toEqual([]);
    const key = "p:courier:steadfast:rl:aaaa";
    expect(await redis.exists(key)).toBe(1);
    const ttl = await redis.pttl(key);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(120000);
  });

  it("2. a second call at the same instant waits about 1000 ms", async () => {
    const c = clock();
    const rl = createRateLimiter({ rpm: 60, redis, now: c.now, sleep: c.sleep });
    await rl.acquire("aaaa");
    await rl.acquire("aaaa");
    expect(c.state.sleeps).toEqual([1000]);
  });

  it("3. a wait over 2 s rejects with RATE_LIMITED_LOCAL and does not sleep", async () => {
    const c = clock();
    const rl = createRateLimiter({ rpm: 6, redis, now: c.now, sleep: c.sleep });
    await rl.acquire("aaaa");
    const err = await rl.acquire("aaaa").catch((e) => e);
    expect(err.code).toBe("RATE_LIMITED_LOCAL");
    expect(err.statusCode).toBe(503);
    expect(c.state.sleeps).toEqual([]);
  });

  it("4. buckets are per key", async () => {
    const c = clock();
    const rl = createRateLimiter({ rpm: 6, redis, now: c.now, sleep: c.sleep });
    await rl.acquire("aaaa");
    await expect(rl.acquire("aaaa")).rejects.toMatchObject({ code: "RATE_LIMITED_LOCAL" });
    await expect(rl.acquire("bbbb")).resolves.toBeUndefined();
    expect(c.state.sleeps).toEqual([]);
  });

  it("5. two limiter instances share the bucket", async () => {
    const c = clock();
    const a = createRateLimiter({ rpm: 60, redis, now: c.now, sleep: c.sleep });
    const b = createRateLimiter({ rpm: 60, redis, now: c.now, sleep: c.sleep });
    await a.acquire("aaaa");
    await b.acquire("aaaa");
    expect(c.state.sleeps).toEqual([1000]);
  });

  it("6. rpm 800 gives a burst of 14, and the 15th waits", async () => {
    const c = clock();
    const rl = createRateLimiter({ rpm: 800, redis, now: c.now, sleep: c.sleep });
    expect(rl.capacity).toBe(14);
    for (let i = 0; i < 14; i += 1) await rl.acquire("aaaa");
    expect(c.state.sleeps).toEqual([]);
    await rl.acquire("aaaa");
    expect(c.state.sleeps).toHaveLength(1);
  });

  it("stores the bucket under rateLimitKey only", async () => {
    const c = clock();
    const rl = createRateLimiter({ rpm: 60, redis, now: c.now, sleep: c.sleep });
    await rl.acquire("aaaa");
    expect(await redis.keys("*")).toEqual([rateLimitKey("aaaa")]);
  });
});
