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
});
