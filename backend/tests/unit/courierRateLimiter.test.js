const { createRateLimiter, rateLimitKey } = require("../../src/service/couriers/courierRateLimiter");

describe("courierRateLimiter (config and fail-open)", () => {
  const saved = process.env.COURIER_STEADFAST_RPM_PER_KEY;
  afterEach(() => {
    if (saved === undefined) delete process.env.COURIER_STEADFAST_RPM_PER_KEY;
    else process.env.COURIER_STEADFAST_RPM_PER_KEY = saved;
    jest.restoreAllMocks();
  });

  it("7. rpm defaults to 800, reads the env, and capacity is ceil(rpm / 60)", () => {
    const redis = { eval: jest.fn() };
    delete process.env.COURIER_STEADFAST_RPM_PER_KEY;
    expect(createRateLimiter({ redis }).rpm).toBe(800);
    expect(createRateLimiter({ redis }).capacity).toBe(Math.ceil(800 / 60));
    process.env.COURIER_STEADFAST_RPM_PER_KEY = "120";
    const rl = createRateLimiter({ redis });
    expect(rl.rpm).toBe(120);
    expect(rl.capacity).toBe(2);
    expect(createRateLimiter({ rpm: 5, redis }).capacity).toBe(1);
  });

  it("8. a redis failure lets the call through with one warning", async () => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    const redis = { eval: jest.fn().mockRejectedValue(new Error("down")) };
    const rl = createRateLimiter({ rpm: 60, redis });
    await expect(rl.acquire("abc")).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith("[Courier:rl] redis unavailable");
  });

  it("8b. the outage warning is throttled to once per 60 s", async () => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    const redis = { eval: jest.fn().mockRejectedValue(new Error("down")) };
    let t = 1_000_000;
    const rl = createRateLimiter({ rpm: 60, redis, now: () => t });
    await rl.acquire("abc");
    await rl.acquire("abc");
    t += 59_000;
    await rl.acquire("abc");
    expect(warn).toHaveBeenCalledTimes(1);
    t += 1_000;
    await rl.acquire("abc");
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it("8c. a Lua reply that is not a finite number lets the call through with one fixed warning", async () => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    const sleep = jest.fn();
    for (const reply of ["nan", "inf", undefined, {}, Infinity]) {
      warn.mockClear();
      const redis = { eval: jest.fn().mockResolvedValue(reply) };
      const rl = createRateLimiter({ rpm: 60, redis, sleep });
      await expect(rl.acquire("abc")).resolves.toBeUndefined();
      expect(redis.eval).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith("[Courier:rate] bad limiter reply");
    }
    expect(sleep).not.toHaveBeenCalled();
  });

  it("9. rateLimitKey builds the Redis key", () => {
    expect(rateLimitKey("abc")).toBe("p:courier:steadfast:rl:abc");
  });

  describe("per-provider keys and defaults", () => {
    const savedEnv = { s: process.env.COURIER_STEADFAST_RPM_PER_KEY, p: process.env.COURIER_PATHAO_RPM_PER_KEY };
    afterEach(() => {
      for (const [k, v] of [["COURIER_STEADFAST_RPM_PER_KEY", savedEnv.s], ["COURIER_PATHAO_RPM_PER_KEY", savedEnv.p]]) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    });

    it("keys are per provider and steadfast stays the default", () => {
      expect(rateLimitKey("abc")).toBe("p:courier:steadfast:rl:abc");
      expect(rateLimitKey("abc", "steadfast")).toBe("p:courier:steadfast:rl:abc");
      expect(rateLimitKey("abc", "pathao")).toBe("p:courier:pathao:rl:abc");
    });

    it("pathao defaults to 60 rpm (capacity 1) and reads COURIER_PATHAO_RPM_PER_KEY", () => {
      const redis = { eval: jest.fn() };
      delete process.env.COURIER_PATHAO_RPM_PER_KEY;
      const rl = createRateLimiter({ provider: "pathao", redis });
      expect(rl.rpm).toBe(60);
      expect(rl.capacity).toBe(1);
      process.env.COURIER_PATHAO_RPM_PER_KEY = "120";
      expect(createRateLimiter({ provider: "pathao", redis }).capacity).toBe(2);
    });

    it("steadfast default capacity is unchanged (14) and ignores the pathao env", () => {
      process.env.COURIER_PATHAO_RPM_PER_KEY = "120";
      delete process.env.COURIER_STEADFAST_RPM_PER_KEY;
      expect(createRateLimiter({ redis: { eval: jest.fn() } }).capacity).toBe(14);
    });

    it("a pathao limiter takes tokens from the pathao key", async () => {
      const redis = { eval: jest.fn().mockResolvedValue(0) };
      await createRateLimiter({ provider: "pathao", redis }).acquire("abc");
      expect(redis.eval.mock.calls[0][2]).toBe("p:courier:pathao:rl:abc");
    });
  });
});
