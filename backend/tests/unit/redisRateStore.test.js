const { testRedis, flushRedis, closeRedis } = require("../helpers/redis");
const { RedisRateStore } = require("../../src/middleware/redisRateStore");

// The express-rate-limit store behind the Steadfast webhook ceiling: counts in the test Redis,
// every key carries an expiry, and any Redis trouble lets the request through (fail open).
describe("RedisRateStore", () => {
  let client;
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const store = (windowMs = 60000, c = client) => {
    const s = new RedisRateStore({ prefix: "p:rl:test:", client: c });
    s.init({ windowMs });
    return s;
  };

  beforeAll(async () => {
    client = testRedis();
    if (client.status !== "ready") await new Promise((resolve) => client.once("ready", resolve));
  });
  beforeEach(() => flushRedis());
  afterEach(() => jest.restoreAllMocks());
  afterAll(() => closeRedis());

  it("1. five increments count 1..5 with a reset inside the window, then 1 again once the window is over", async () => {
    const s = store(200);
    expect(s.localKeys).toBe(false);
    const before = Date.now();
    for (let i = 1; i <= 5; i += 1) {
      const { totalHits, resetTime } = await s.increment("abc");
      expect(totalHits).toBe(i);
      expect(resetTime).toBeInstanceOf(Date);
      expect(resetTime.getTime()).toBeGreaterThan(before);
      expect(resetTime.getTime()).toBeLessThanOrEqual(Date.now() + 200);
    }
    // the key lives under the prefix and always has an expiry
    expect(await client.pttl("p:rl:test:abc")).toBeGreaterThan(0);
    await sleep(250);
    expect((await s.increment("abc")).totalHits).toBe(1);
  });

  it("1b. a key that lost its expiry gets one back on the next increment (never a key without TTL)", async () => {
    const s = store(60000);
    await client.set("p:rl:test:stuck", "7");
    expect(await client.pttl("p:rl:test:stuck")).toBe(-1);
    expect((await s.increment("stuck")).totalHits).toBe(8);
    const ttl = await client.pttl("p:rl:test:stuck");
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(60000);
  });

  it("1c2. (fix I1) decrement never creates a key: an expired or missing key stays missing", async () => {
    const s = store();
    await s.decrement("gone");
    expect(await client.exists("p:rl:test:gone")).toBe(0);
  });

  it("1c. resetKey starts the count again; decrement takes one off; keys are separate", async () => {
    const s = store();
    await s.increment("a");
    await s.increment("a");
    await s.increment("b");
    await s.decrement("a");
    expect((await s.increment("a")).totalHits).toBe(2);
    await s.resetKey("a");
    expect((await s.increment("a")).totalHits).toBe(1);
    expect((await s.increment("b")).totalHits).toBe(2);
  });

  it("1d. a failing Redis lets the request through with one fixed warning and never throws", async () => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    const broken = { status: "ready", eval: jest.fn().mockRejectedValue(new Error("redis://user:pw@host down")), del: jest.fn().mockRejectedValue(new Error("x")) };
    const s = store(60000, broken);
    await expect(s.increment("abc")).resolves.toEqual({ totalHits: 0, resetTime: undefined });
    await expect(s.decrement("abc")).resolves.toBeUndefined();
    await expect(s.resetKey("abc")).resolves.toBeUndefined();
    expect(warn.mock.calls).toEqual([["[RateLimit:redis] unavailable"]]);
  });

  it("1e. a Redis that is not ready is not asked at all, and one that never answers gives up within 250 ms", async () => {
    jest.spyOn(console, "warn").mockImplementation(() => {});
    const offline = { status: "reconnecting", eval: jest.fn() };
    await expect(store(60000, offline).increment("abc")).resolves.toEqual({ totalHits: 0, resetTime: undefined });
    expect(offline.eval).not.toHaveBeenCalled();

    const hanging = { status: "ready", eval: jest.fn(() => new Promise(() => {})) };
    const t0 = Date.now();
    await expect(store(60000, hanging).increment("abc")).resolves.toEqual({ totalHits: 0, resetTime: undefined });
    expect(Date.now() - t0).toBeLessThan(1000);
  });

  it("1e2. init keeps the 60 s default without a window; decrement and reset skip a Redis that is not ready", async () => {
    const offline = { status: "connecting", eval: jest.fn(), del: jest.fn() };
    const s = new RedisRateStore({ prefix: "p:rl:test:", client: offline });
    s.init();
    s.init({});
    expect(s.windowMs).toBe(60000);
    await s.decrement("a");
    await s.resetKey("a");
    expect(offline.eval).not.toHaveBeenCalled();
    expect(offline.del).not.toHaveBeenCalled();
  });

  it("1f. the warning repeats at most once a minute per store", async () => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    let t = 1_000_000;
    const broken = { status: "ready", eval: jest.fn().mockRejectedValue(new Error("down")) };
    const s = new RedisRateStore({ prefix: "p:rl:test:", client: broken, now: () => t });
    s.init({ windowMs: 60000 });
    await s.increment("a");
    await s.increment("a");
    t += 59_000;
    await s.increment("a");
    expect(warn).toHaveBeenCalledTimes(1);
    t += 1_000;
    await s.increment("a");
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it("1g. without an injected client it uses the app's cache client", () => {
    const { cache } = require("../../src/config/redis.config");
    const s = new RedisRateStore({ prefix: "p:rl:x:" });
    expect(s.client).toBe(cache);
    return Promise.allSettled([cache.quit(), require("../../src/config/redis.config").connection.quit()]);
  });
});

describe("hookFailureBudget", () => {
  const { hookFailureBudget } = require("../../src/middleware/rateLimit.middleware");
  let client;

  beforeAll(async () => {
    client = testRedis();
    if (client.status !== "ready") await new Promise((resolve) => client.once("ready", resolve));
  });
  beforeEach(() => flushRedis());
  afterEach(() => {
    delete process.env.COURIER_WEBHOOK_RATE_PER_MIN;
    jest.restoreAllMocks();
  });
  afterAll(() => closeRedis());

  it("counts per key and minute, within up to the limit (env read per call), with a 120 s expiry", async () => {
    process.env.COURIER_WEBHOOK_RATE_PER_MIN = "3";
    const now = 60000 * 1000 + 5;
    const results = [];
    for (let i = 0; i < 4; i += 1) results.push(await hookFailureBudget("key-a", { now, client }));
    expect(results).toEqual([true, true, true, false]);
    const ttl = await client.ttl(`p:courier:hook-fail:key-a:${Math.floor(now / 60000)}`);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(120);
    // another key and the next minute are separate
    expect(await hookFailureBudget("key-b", { now, client })).toBe(true);
    expect(await hookFailureBudget("key-a", { now: now + 60000, client })).toBe(true);
    delete process.env.COURIER_WEBHOOK_RATE_PER_MIN;
    expect(await hookFailureBudget("key-a", { now, client })).toBe(true); // default 120
  });

  it("(fix M1) counts and expires in one step: a budget key that lost its TTL gets one back", async () => {
    const now = 60000 * 2000;
    const key = `p:courier:hook-fail:key-c:${Math.floor(now / 60000)}`;
    await client.set(key, "4");
    expect(await hookFailureBudget("key-c", { now, client })).toBe(true);
    expect(await client.get(key)).toBe("5");
    const ttl = await client.ttl(key);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(120);
  });

  it("fails open on a Redis error, a Redis that is not ready, or one that never answers", async () => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    await expect(hookFailureBudget("k", { client: { status: "ready", eval: jest.fn().mockRejectedValue(new Error("down")) } })).resolves.toBe(true);
    const offline = { status: "end", eval: jest.fn() };
    await expect(hookFailureBudget("k", { client: offline })).resolves.toBe(true);
    expect(offline.eval).not.toHaveBeenCalled();
    const t0 = Date.now();
    await expect(hookFailureBudget("k", { client: { status: "ready", eval: jest.fn(() => new Promise(() => {})) } })).resolves.toBe(true);
    expect(Date.now() - t0).toBeLessThan(1000);
    for (const call of warn.mock.calls) expect(call).toEqual(["[Courier:webhook] failure budget unavailable"]);
  });

  it("builds with no options at all and keeps the defaults", () => {
    const s = new RedisRateStore();
    expect(s).toMatchObject({ prefix: undefined, localKeys: false, windowMs: 60000, injectedClient: null });
    expect(s.now).toBe(Date.now);
  });
});

// Final re-review N1: the per-IP budget for Steadfast webhook keys that match no live store
describe("unknownKeyBudget", () => {
  const { unknownKeyBudget } = require("../../src/middleware/rateLimit.middleware");
  const WINDOW = 15 * 60 * 1000;
  let client;

  beforeAll(async () => {
    client = testRedis();
    if (client.status !== "ready") await new Promise((resolve) => client.once("ready", resolve));
  });
  beforeEach(() => flushRedis());
  afterEach(() => {
    delete process.env.COURIER_WEBHOOK_UNKNOWN_PER_IP;
    jest.restoreAllMocks();
  });
  afterAll(() => closeRedis());

  it("counts per IP and 15-minute window up to the limit (env read per call), with a 15-minute expiry", async () => {
    process.env.COURIER_WEBHOOK_UNKNOWN_PER_IP = "3";
    const now = WINDOW * 1000 + 5;
    const results = [];
    for (let i = 0; i < 4; i += 1) results.push(await unknownKeyBudget("10.0.0.1", { now, client }));
    expect(results).toEqual([true, true, true, false]);
    const ttl = await client.ttl(`p:courier:hook-unknown:10.0.0.1:${Math.floor(now / WINDOW)}`);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(900);
    // another IP and the next window are separate
    expect(await unknownKeyBudget("10.0.0.2", { now, client })).toBe(true);
    expect(await unknownKeyBudget("10.0.0.1", { now: now + WINDOW, client })).toBe(true);
    delete process.env.COURIER_WEBHOOK_UNKNOWN_PER_IP;
    expect(await unknownKeyBudget("10.0.0.1", { now, client })).toBe(true); // default 300
  });

  it("counts and expires in one step: a budget key that lost its TTL gets one back", async () => {
    const now = WINDOW * 2000;
    const key = `p:courier:hook-unknown:10.0.0.3:${Math.floor(now / WINDOW)}`;
    await client.set(key, "4");
    expect(await unknownKeyBudget("10.0.0.3", { now, client })).toBe(true);
    expect(await client.get(key)).toBe("5");
    const ttl = await client.ttl(key);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(900);
  });

  it("fails open on a Redis error, a Redis that is not ready, or one that never answers, with a fixed warning", async () => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    await expect(unknownKeyBudget("ip", { client: { status: "ready", eval: jest.fn().mockRejectedValue(new Error("redis://secret@host")) } })).resolves.toBe(true);
    const offline = { status: "reconnecting", eval: jest.fn() };
    await expect(unknownKeyBudget("ip", { client: offline })).resolves.toBe(true);
    expect(offline.eval).not.toHaveBeenCalled();
    const t0 = Date.now();
    await expect(unknownKeyBudget("ip", { client: { status: "ready", eval: jest.fn(() => new Promise(() => {})) } })).resolves.toBe(true);
    expect(Date.now() - t0).toBeLessThan(1000);
    for (const call of warn.mock.calls) expect(call).toEqual(["[Courier:webhook] unknown-key budget unavailable"]);
  });
});
