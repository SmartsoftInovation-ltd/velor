const { createRateLimiter } = require("../../src/service/couriers/courierRateLimiter");

describe("courierRateLimiter (stub)", () => {
  const saved = process.env.COURIER_STEADFAST_RPM_PER_KEY;
  afterEach(() => {
    if (saved === undefined) delete process.env.COURIER_STEADFAST_RPM_PER_KEY;
    else process.env.COURIER_STEADFAST_RPM_PER_KEY = saved;
  });

  it("defaults rpm to 800 and accepts an override", () => {
    delete process.env.COURIER_STEADFAST_RPM_PER_KEY;
    expect(createRateLimiter().rpm).toBe(800);
    expect(createRateLimiter({ rpm: 5 }).rpm).toBe(5);
  });

  it("acquire resolves with undefined", async () => {
    await expect(createRateLimiter().acquire("abc")).resolves.toBeUndefined();
  });
});
