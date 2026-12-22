const { cache, __reset } = require("../mocks/redisCache");
const { keyFingerprint, createPauseStore } = require("../../src/service/couriers/courierPauseStore");

const KEY = "sf-test-api-key-0123456789abcdefABCD";
const T0 = new Date("2026-12-22T10:00:00Z");
const MIN = 60 * 1000;

describe("courierPauseStore", () => {
  let store;
  beforeEach(() => {
    __reset();
    jest.useFakeTimers({ now: T0 });
    store = createPauseStore({ redis: cache });
  });
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it("keyFingerprint is 16 hex chars, stable, and throws on empty", () => {
    const h = keyFingerprint(KEY);
    expect(h).toMatch(/^[0-9a-f]{16}$/);
    expect(keyFingerprint(KEY)).toBe(h);
    expect(keyFingerprint(KEY + "x")).not.toBe(h);
    expect(() => keyFingerprint("")).toThrow();
    expect(() => keyFingerprint(null)).toThrow();
  });

  it("stores a key pause with a 3600s TTL and reads it back", async () => {
    const h = keyFingerprint(KEY);
    const until = new Date(T0.getTime() + 60 * MIN);
    await store.setKeyPause("steadfast", h, { reason: "lockout", until });
    expect(await store.getKeyPause("steadfast", h)).toEqual({ reason: "lockout", until });
    expect(await cache.ttl(`p:courier:steadfast:pause:${h}`)).toBe(3600);
  });

  it("returns null once the pause has expired", async () => {
    const h = keyFingerprint(KEY);
    await store.setKeyPause("steadfast", h, { reason: "lockout", until: new Date(T0.getTime() + 60 * MIN) });
    jest.setSystemTime(new Date(T0.getTime() + 60 * MIN + 1000));
    expect(await store.getKeyPause("steadfast", h)).toBeNull();
  });

  it("honours an injected clock for TTL and expiry", async () => {
    let t = Date.parse("2030-01-01T00:00:00Z");
    const s = createPauseStore({ redis: cache, now: () => t });
    await s.setKeyPause("steadfast", "abc", { reason: "lockout", until: new Date(t + 10 * MIN) });
    expect(await cache.ttl("p:courier:steadfast:pause:abc")).toBe(600);
    expect((await s.getKeyPause("steadfast", "abc")).reason).toBe("lockout");
    t += 11 * MIN;
    expect(await s.getKeyPause("steadfast", "abc")).toBeNull();
  });

  it("clearKeyPause removes the pause", async () => {
    const h = keyFingerprint(KEY);
    await store.setKeyPause("steadfast", h, { reason: "lockout", until: new Date(T0.getTime() + 60 * MIN) });
    await store.clearKeyPause("steadfast", h);
    expect(await store.getKeyPause("steadfast", h)).toBeNull();
  });

  it("stores a provider suspension without expiry and clears it", async () => {
    const at = new Date(T0.getTime());
    await store.setProviderSuspension("steadfast", { message: "maintenance", at });
    expect(await store.getProviderSuspension("steadfast")).toEqual({ message: "maintenance", at });
    expect(await cache.ttl("p:courier:steadfast:suspended")).toBe(-1);
    await store.clearProviderSuspension("steadfast");
    expect(await store.getProviderSuspension("steadfast")).toBeNull();
  });

  it("fails open when redis rejects", async () => {
    const boom = () => Promise.reject(new Error("down"));
    const bad = createPauseStore({ redis: { get: boom, set: boom, del: boom } });
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    const h = keyFingerprint(KEY);
    expect(await bad.getKeyPause("steadfast", h)).toBeNull();
    await expect(
      bad.setKeyPause("steadfast", h, { reason: "lockout", until: new Date(T0.getTime() + MIN) })
    ).resolves.toBeUndefined();
    await expect(bad.clearKeyPause("steadfast", h)).resolves.toBeUndefined();
    expect(await bad.getProviderSuspension("steadfast")).toBeNull();
    expect(warn).toHaveBeenCalled();
    for (const call of warn.mock.calls) expect(call).toEqual(["[Courier:pause] redis unavailable"]);
  });

  it("never stores the raw API key", async () => {
    const h = keyFingerprint(KEY);
    await store.setKeyPause("steadfast", h, { reason: "lockout", until: new Date(T0.getTime() + 60 * MIN) });
    await store.setProviderSuspension("steadfast", { message: "x", at: T0 });
    for (const k of [`p:courier:steadfast:pause:${h}`, "p:courier:steadfast:suspended"]) {
      expect(k).not.toContain(KEY);
      expect(await cache.get(k)).not.toContain(KEY);
    }
  });

  it("requiring the module does not open a redis connection", () => {
    jest.isolateModules(() => {
      jest.doMock("../../src/config/redis.config", () => {
        throw new Error("redis resolved eagerly");
      });
      expect(() => require("../../src/service/couriers/courierPauseStore")).not.toThrow();
      jest.dontMock("../../src/config/redis.config");
    });
  });
});
