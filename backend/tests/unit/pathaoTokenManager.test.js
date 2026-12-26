// Pathao token manager (PTH-003): Redis cache keyed by tenant + credential hash, early refresh,
// refresh → password fallback once, then COURIER_AUTH_FAILED + pause, single-flight lock.
// Redis is an in-memory fake; time and sleep are injected, so no real timers run.
const nock = require("nock");
const { credHash, createTokenManager } = require("../../src/service/couriers/providers/pathao/pathaoTokenManager");
const { createPauseStore } = require("../../src/service/couriers/courierPauseStore");
const { useLogScan } = require("../helpers/pathaoLogScan");

// Fails a test whose console output holds a Pathao secret, token or full phone number
useLogScan();

nock.disableNetConnect();

const DAY = 24 * 60 * 60 * 1000;
const EXPIRES_IN = 432000; // 5 days
const SECRETS = ["ACCESS-TOKEN-1", "REFRESH-TOKEN-1", "ACCESS-TOKEN-2", "REFRESH-TOKEN-2", "CS-SECRET-xyz", "PW-secret-123"];

function fakeRedis(clock) {
  const store = new Map();
  const live = (key) => {
    const e = store.get(key);
    if (!e) return null;
    if (e.expiresAt !== null && e.expiresAt <= clock.t) {
      store.delete(key);
      return null;
    }
    return e;
  };
  const r = {
    store,
    failing: false,
    calls: [],
    async get(key) {
      r.calls.push(["get", key]);
      if (r.failing) throw new Error("ECONNREFUSED");
      const e = live(key);
      return e ? e.value : null;
    },
    async set(key, value, ...args) {
      r.calls.push(["set", key, ...args]);
      if (r.failing) throw new Error("ECONNREFUSED");
      let nx = false;
      let ttl = null;
      for (let i = 0; i < args.length; i += 1) {
        const a = String(args[i]).toUpperCase();
        if (a === "NX") nx = true;
        if (a === "PX") ttl = Number(args[(i += 1)]);
        if (a === "EX") ttl = Number(args[(i += 1)]) * 1000;
      }
      if (nx && live(key)) return null;
      store.set(key, { value: String(value), expiresAt: ttl === null ? null : clock.t + ttl });
      return "OK";
    },
    async del(key) {
      r.calls.push(["del", key]);
      if (r.failing) throw new Error("ECONNREFUSED");
      return store.delete(key) ? 1 : 0;
    },
  };
  return r;
}

const okToken = (n = 1, expiresIn = EXPIRES_IN) => ({
  ok: true,
  httpStatus: 200,
  data: { token_type: "Bearer", expires_in: expiresIn, access_token: `ACCESS-TOKEN-${n}`, refresh_token: `REFRESH-TOKEN-${n}` },
  error: null,
  uncertain: false,
});
const tokenFailed = (httpStatus = 401) => ({
  ok: false,
  httpStatus,
  data: null,
  error: { code: "COURIER_TOKEN_FAILED", message: "Pathao refused the client id, secret, email or password", fields: null, retryable: false },
  uncertain: false,
});
const unavailable = (httpStatus = 503) => ({
  ok: false,
  httpStatus,
  data: null,
  error: { code: "COURIER_UNAVAILABLE", message: "Pathao had a server error", fields: null, retryable: true },
  uncertain: false,
});

const ctx = (over = {}) => ({
  tenantId: "tenant-1",
  environment: "sandbox",
  credentials: { clientId: "client-1", clientSecret: "CS-SECRET-xyz", username: "seller@example.test", password: "PW-secret-123" },
  ...over,
});

describe("pathaoTokenManager", () => {
  let clock;
  let redis;
  let pauseStore;
  let issue;
  let logged;
  let sleeps;

  const make = (over = {}) =>
    createTokenManager({
      redis,
      issue,
      pauseStore,
      now: () => clock.t,
      sleep: async (ms) => {
        sleeps.push(ms);
        await new Promise((r) => setImmediate(r));
      },
      ...over,
    });
  const tokenKey = (c = ctx()) => `t:${c.tenantId}:courier:pathao:token:${credHash(c)}`;
  const lockKey = (c = ctx()) => `t:${c.tenantId}:courier:pathao:token-lock:${credHash(c)}`;
  const cached = (c = ctx()) => {
    const e = redis.store.get(tokenKey(c));
    return e ? JSON.parse(e.value) : null;
  };

  beforeEach(() => {
    clock = { t: Date.UTC(2026, 11, 1) };
    redis = fakeRedis(clock);
    pauseStore = createPauseStore({ redis, now: () => clock.t });
    issue = jest.fn();
    logged = [];
    sleeps = [];
    for (const m of ["log", "info", "warn", "error", "debug"]) {
      jest.spyOn(console, m).mockImplementation((...args) => logged.push(args));
    }
  });

  afterEach(() => {
    // No token or credential secret may ever reach the console; every argument is a string.
    const text = JSON.stringify(logged);
    for (const s of SECRETS) expect(text).not.toContain(s);
    for (const args of logged) for (const a of args) expect(typeof a).toBe("string");
    jest.restoreAllMocks();
  });

  describe("credHash", () => {
    it("is 16 hex chars and stable", () => {
      expect(credHash(ctx())).toMatch(/^[0-9a-f]{16}$/);
      expect(credHash(ctx())).toBe(credHash(ctx()));
    });

    it("changes when the environment, client id or username changes", () => {
      const base = credHash(ctx());
      expect(credHash(ctx({ environment: "live" }))).not.toBe(base);
      expect(credHash(ctx({ credentials: { ...ctx().credentials, clientId: "client-2" } }))).not.toBe(base);
      expect(credHash(ctx({ credentials: { ...ctx().credentials, username: "other@example.test" } }))).not.toBe(base);
    });

    it("does not depend on the secret or password, and never contains them", () => {
      const other = ctx({ credentials: { ...ctx().credentials, clientSecret: "x", password: "y" } });
      expect(credHash(other)).toBe(credHash(ctx()));
    });

    it("treats a missing environment as live", () => {
      expect(credHash(ctx({ environment: undefined }))).toBe(credHash(ctx({ environment: "live" })));
    });

    it("throws when client id or username is missing", () => {
      expect(() => credHash(ctx({ credentials: { username: "u" } }))).toThrow(/clientId and username/);
      expect(() => credHash({})).toThrow(/clientId and username/);
    });
  });

  it("throws at construction when issue is not a function", () => {
    expect(() => createTokenManager({ redis, pauseStore })).toThrow(/issue/);
  });

  describe("getAccessToken", () => {
    it("issues with the password grant on a cold cache and stores the token under tenant + hash", async () => {
      issue.mockResolvedValue(okToken(1));
      const tm = make();

      await expect(tm.getAccessToken(ctx())).resolves.toBe("ACCESS-TOKEN-1");

      expect(issue).toHaveBeenCalledTimes(1);
      expect(issue).toHaveBeenCalledWith({ grant: "password", environment: "sandbox", credentials: ctx().credentials });
      const key = tokenKey();
      expect(key).toContain("tenant-1");
      expect(key).toContain(credHash(ctx()));
      expect(cached()).toEqual({
        accessToken: "ACCESS-TOKEN-1",
        refreshToken: "REFRESH-TOKEN-1",
        expiresAt: clock.t + EXPIRES_IN * 1000,
        issuedAt: clock.t,
      });
      // TTL = expires_in + 30 days, so the refresh token outlives the access token
      const set = redis.calls.find((c) => c[0] === "set" && c[1] === key);
      expect(set.slice(2)).toEqual(["PX", EXPIRES_IN * 1000 + 30 * DAY]);
      // lock taken with NX PX 10000 and released
      expect(redis.calls).toContainEqual(["set", lockKey(), "NX", "PX", 10000]);
      expect(redis.store.has(lockKey())).toBe(false);
    });

    it("returns the cached token without calling Pathao (cache hit)", async () => {
      issue.mockResolvedValue(okToken(1));
      const tm = make();
      await tm.getAccessToken(ctx());
      clock.t += 3 * DAY;

      await expect(tm.getAccessToken(ctx())).resolves.toBe("ACCESS-TOKEN-1");
      expect(issue).toHaveBeenCalledTimes(1);
    });

    it("keeps using the token until exactly 24 h are left, then refreshes", async () => {
      issue.mockResolvedValueOnce(okToken(1)).mockResolvedValueOnce(okToken(2));
      const tm = make();
      await tm.getAccessToken(ctx());

      clock.t += 4 * DAY - 1; // 24 h + 1 ms left
      await expect(tm.getAccessToken(ctx())).resolves.toBe("ACCESS-TOKEN-1");
      clock.t += 1; // exactly 24 h left
      await expect(tm.getAccessToken(ctx())).resolves.toBe("ACCESS-TOKEN-2");

      expect(issue).toHaveBeenCalledTimes(2);
      expect(issue).toHaveBeenLastCalledWith({
        grant: "refresh_token",
        environment: "sandbox",
        credentials: ctx().credentials,
        refreshToken: "REFRESH-TOKEN-1",
      });
      expect(cached()).toMatchObject({ accessToken: "ACCESS-TOKEN-2", refreshToken: "REFRESH-TOKEN-2" });
    });

    it("honours a custom refreshBeforeMs", async () => {
      issue.mockResolvedValueOnce(okToken(1)).mockResolvedValueOnce(okToken(2));
      const tm = make({ refreshBeforeMs: 1000 });
      await tm.getAccessToken(ctx());
      clock.t += EXPIRES_IN * 1000 - 1001;
      await expect(tm.getAccessToken(ctx())).resolves.toBe("ACCESS-TOKEN-1");
      clock.t += 1;
      await expect(tm.getAccessToken(ctx())).resolves.toBe("ACCESS-TOKEN-2");
    });

    it("keeps the old refresh token when Pathao does not send a new one", async () => {
      const noRefresh = okToken(2);
      delete noRefresh.data.refresh_token;
      issue.mockResolvedValueOnce(okToken(1)).mockResolvedValueOnce(noRefresh);
      const tm = make();
      await tm.getAccessToken(ctx());
      clock.t += 4 * DAY;
      await tm.getAccessToken(ctx());
      expect(cached()).toMatchObject({ accessToken: "ACCESS-TOKEN-2", refreshToken: "REFRESH-TOKEN-1" });
    });

    it("uses 5 days when expires_in is missing or invalid", async () => {
      const bad = okToken(1);
      bad.data.expires_in = "soon";
      issue.mockResolvedValue(bad);
      await make().getAccessToken(ctx());
      expect(cached().expiresAt).toBe(clock.t + EXPIRES_IN * 1000);
    });

    it("refresh 401 → falls back to the password grant once", async () => {
      issue.mockResolvedValueOnce(okToken(1)).mockResolvedValueOnce(tokenFailed(401)).mockResolvedValueOnce(okToken(2));
      const tm = make();
      await tm.getAccessToken(ctx());
      clock.t += 4 * DAY + 1;

      await expect(tm.getAccessToken(ctx())).resolves.toBe("ACCESS-TOKEN-2");
      expect(issue).toHaveBeenCalledTimes(3);
      expect(issue.mock.calls[1][0].grant).toBe("refresh_token");
      expect(issue.mock.calls[2][0].grant).toBe("password");
    });

    it("refresh 400 also falls back to the password grant", async () => {
      issue.mockResolvedValueOnce(okToken(1)).mockResolvedValueOnce(tokenFailed(400)).mockResolvedValueOnce(okToken(2));
      const tm = make();
      await tm.getAccessToken(ctx());
      clock.t += 4 * DAY + 1;
      await expect(tm.getAccessToken(ctx())).resolves.toBe("ACCESS-TOKEN-2");
    });

    it("refresh and password both 401 → COURIER_AUTH_FAILED, credentials paused, no secret in the error", async () => {
      issue.mockResolvedValueOnce(okToken(1)).mockResolvedValueOnce(tokenFailed(401)).mockResolvedValueOnce(tokenFailed(401));
      const onAuthFailed = jest.fn();
      const tm = make({ onAuthFailed });
      await tm.getAccessToken(ctx());
      clock.t += 5 * DAY + 1; // access token expired; refresh token still cached

      const err = await tm.getAccessToken(ctx()).catch((e) => e);

      expect(err.code).toBe("COURIER_AUTH_FAILED");
      expect(err.statusCode).toBe(502);
      expect(err.isOperationalError).toBe(true);
      expect(err.message).toMatch(/Pathao refused the login/);
      const dump = JSON.stringify({ message: err.message, data: err.data, stack: err.stack });
      for (const s of SECRETS) expect(dump).not.toContain(s);
      expect(issue).toHaveBeenCalledTimes(3);

      const pause = await pauseStore.getKeyPause("pathao", credHash(ctx()));
      expect(pause).toMatchObject({ reason: "auth" });
      expect(onAuthFailed).toHaveBeenCalledWith({ tenantId: "tenant-1", hash: credHash(ctx()) });
      expect(redis.store.has(lockKey())).toBe(false);
    });

    it("never surfaces the internal COURIER_TOKEN_FAILED code", async () => {
      issue.mockResolvedValue(tokenFailed(422));
      const err = await make().getAccessToken(ctx()).catch((e) => e);
      expect(err.code).toBe("COURIER_AUTH_FAILED");
      expect(JSON.stringify(err)).not.toContain("COURIER_TOKEN_FAILED");
    });

    it("no refresh token + password 400 → COURIER_AUTH_FAILED after a single call", async () => {
      issue.mockResolvedValue(tokenFailed(400));
      const err = await make().getAccessToken(ctx()).catch((e) => e);
      expect(err.code).toBe("COURIER_AUTH_FAILED");
      expect(issue).toHaveBeenCalledTimes(1);
    });

    it("an onAuthFailed that throws does not hide COURIER_AUTH_FAILED", async () => {
      issue.mockResolvedValue(tokenFailed(401));
      const tm = make({ onAuthFailed: () => { throw new Error("boom"); } });
      await expect(tm.getAccessToken(ctx())).rejects.toMatchObject({ code: "COURIER_AUTH_FAILED" });
    });

    it("does not call Pathao while the credentials are paused for auth", async () => {
      await pauseStore.setKeyPause("pathao", credHash(ctx()), { reason: "auth", until: clock.t + DAY });
      await expect(make().getAccessToken(ctx())).rejects.toMatchObject({ code: "COURIER_AUTH_FAILED" });
      expect(issue).not.toHaveBeenCalled();
    });

    it("a rate-limit pause does not stop the token call (the client handles it)", async () => {
      await pauseStore.setKeyPause("pathao", credHash(ctx()), { reason: "lockout", until: clock.t + 60000 });
      issue.mockResolvedValue(okToken(1));
      await expect(make().getAccessToken(ctx())).resolves.toBe("ACCESS-TOKEN-1");
    });

    it("refresh 5xx while the old token is still valid → returns the old token, no password grant", async () => {
      issue.mockResolvedValueOnce(okToken(1)).mockResolvedValueOnce(unavailable(503));
      const tm = make();
      await tm.getAccessToken(ctx());
      clock.t += 4 * DAY + 1;

      await expect(tm.getAccessToken(ctx())).resolves.toBe("ACCESS-TOKEN-1");
      expect(issue).toHaveBeenCalledTimes(2);
    });

    it("early refresh 401 then password grant 503 → returns the old token, no pause", async () => {
      issue.mockResolvedValueOnce(okToken(1)).mockResolvedValueOnce(tokenFailed(401)).mockResolvedValueOnce(unavailable(503));
      const tm = make();
      await tm.getAccessToken(ctx());
      clock.t += 4 * DAY + 1; // < 24 h but > 0 left

      await expect(tm.getAccessToken(ctx())).resolves.toBe("ACCESS-TOKEN-1");
      expect(issue).toHaveBeenCalledTimes(3);
      expect(issue.mock.calls[2][0].grant).toBe("password");
      expect(await pauseStore.getKeyPause("pathao", credHash(ctx()))).toBeNull();
      expect(cached()).toMatchObject({ accessToken: "ACCESS-TOKEN-1", refreshToken: "REFRESH-TOKEN-1" });
      expect(redis.store.has(lockKey())).toBe(false);
    });

    it("early refresh 401 then password grant throws (network) → returns the old token", async () => {
      issue.mockResolvedValueOnce(okToken(1)).mockResolvedValueOnce(tokenFailed(401)).mockRejectedValueOnce(new Error("ETIMEDOUT"));
      const tm = make();
      await tm.getAccessToken(ctx());
      clock.t += 4 * DAY + 1;
      await expect(tm.getAccessToken(ctx())).resolves.toBe("ACCESS-TOKEN-1");
    });

    it("refresh 401 then password grant 503 with an expired token → COURIER_UNAVAILABLE, no pause", async () => {
      issue.mockResolvedValueOnce(okToken(1)).mockResolvedValueOnce(tokenFailed(401)).mockResolvedValueOnce(unavailable(503));
      const tm = make();
      await tm.getAccessToken(ctx());
      clock.t += 5 * DAY;
      await expect(tm.getAccessToken(ctx())).rejects.toMatchObject({ code: "COURIER_UNAVAILABLE" });
      expect(await pauseStore.getKeyPause("pathao", credHash(ctx()))).toBeNull();
    });

    it("refresh 5xx with an expired token → COURIER_UNAVAILABLE, no password grant, no pause", async () => {
      issue.mockResolvedValueOnce(okToken(1)).mockResolvedValueOnce(unavailable(503));
      const tm = make();
      await tm.getAccessToken(ctx());
      clock.t += 5 * DAY;

      await expect(tm.getAccessToken(ctx())).rejects.toMatchObject({ code: "COURIER_UNAVAILABLE", statusCode: 502 });
      expect(issue).toHaveBeenCalledTimes(2);
      expect(await pauseStore.getKeyPause("pathao", credHash(ctx()))).toBeNull();
    });

    it("password grant 5xx → COURIER_UNAVAILABLE", async () => {
      issue.mockResolvedValue(unavailable(500));
      await expect(make().getAccessToken(ctx())).rejects.toMatchObject({ code: "COURIER_UNAVAILABLE" });
    });

    it("a 200 without an access token (COURIER_TOKEN_FAILED, NO_TOKEN) is unavailable, not an auth failure", async () => {
      issue.mockResolvedValue({ ok: false, httpStatus: 200, data: null, error: { code: "COURIER_TOKEN_FAILED", message: "x" } });
      await expect(make().getAccessToken(ctx())).rejects.toMatchObject({ code: "COURIER_UNAVAILABLE" });
      expect(await pauseStore.getKeyPause("pathao", credHash(ctx()))).toBeNull();
    });

    it("an ok envelope without an access token is unavailable", async () => {
      issue.mockResolvedValue({ ok: true, httpStatus: 200, data: {}, error: null });
      await expect(make().getAccessToken(ctx())).rejects.toMatchObject({ code: "COURIER_UNAVAILABLE" });
      issue.mockResolvedValue(undefined);
      await expect(make().getAccessToken(ctx())).rejects.toMatchObject({ code: "COURIER_UNAVAILABLE" });
    });

    it("issue throwing a plain error → COURIER_UNAVAILABLE (message not leaked) and the lock is released", async () => {
      issue.mockRejectedValue(new Error("socket hang up ACCESS-TOKEN-1"));
      const err = await make().getAccessToken(ctx()).catch((e) => e);
      expect(err.code).toBe("COURIER_UNAVAILABLE");
      expect(err.message).not.toContain("ACCESS-TOKEN-1");
      expect(redis.store.has(lockKey())).toBe(false);
    });

    it("issue throwing a coded error passes it through and releases the lock", async () => {
      const coded = Object.assign(new Error("Pathao is not configured"), { code: "COURIER_NOT_CONFIGURED", statusCode: 422 });
      issue.mockRejectedValue(coded);
      await expect(make().getAccessToken(ctx())).rejects.toBe(coded);
      expect(redis.store.has(lockKey())).toBe(false);
    });

    it("does not delete a lock it no longer owns", async () => {
      const tm = make();
      issue.mockImplementation(async () => {
        // our lock expired and another worker took it
        redis.store.set(lockKey(), { value: "someone-else", expiresAt: null });
        return okToken(1);
      });
      await tm.getAccessToken(ctx());
      expect(redis.store.get(lockKey()).value).toBe("someone-else");
    });

    it("missing credentials → COURIER_NOT_CONFIGURED without calling Pathao", async () => {
      const tm = make();
      for (const credentials of [undefined, { clientId: "c", username: "u", password: "p" }, { clientId: "c", clientSecret: "s", username: "u" }]) {
        await expect(tm.getAccessToken(ctx({ credentials }))).rejects.toMatchObject({ code: "COURIER_NOT_CONFIGURED", statusCode: 422 });
      }
      await expect(tm.getAccessToken(ctx({ tenantId: "" }))).rejects.toMatchObject({ code: "COURIER_NOT_CONFIGURED" });
      expect(issue).not.toHaveBeenCalled();
    });

    it("ignores a corrupt cache entry and issues a fresh token", async () => {
      redis.store.set(tokenKey(), { value: "{not json", expiresAt: null });
      issue.mockResolvedValue(okToken(1));
      await expect(make().getAccessToken(ctx())).resolves.toBe("ACCESS-TOKEN-1");
      expect(issue.mock.calls[0][0].grant).toBe("password");
    });

    it("switching environment never reuses the other environment's token", async () => {
      issue.mockResolvedValueOnce(okToken(1)).mockResolvedValueOnce(okToken(2));
      const tm = make();
      await expect(tm.getAccessToken(ctx())).resolves.toBe("ACCESS-TOKEN-1");
      await expect(tm.getAccessToken(ctx({ environment: "live" }))).resolves.toBe("ACCESS-TOKEN-2");
      expect(tokenKey()).not.toBe(tokenKey(ctx({ environment: "live" })));
    });

    it("tokens are per tenant even with the same credentials", async () => {
      issue.mockResolvedValueOnce(okToken(1)).mockResolvedValueOnce(okToken(2));
      const tm = make();
      await tm.getAccessToken(ctx());
      await expect(tm.getAccessToken(ctx({ tenantId: "tenant-2" }))).resolves.toBe("ACCESS-TOKEN-2");
    });
  });

  describe("single flight", () => {
    it("10 concurrent calls on one manager → exactly one issue call", async () => {
      let release;
      issue.mockImplementation(() => new Promise((r) => { release = () => r(okToken(1)); }));
      const tm = make();
      const calls = Array.from({ length: 10 }, () => tm.getAccessToken(ctx()));
      await new Promise((r) => setImmediate(r));
      release();
      await expect(Promise.all(calls)).resolves.toEqual(Array(10).fill("ACCESS-TOKEN-1"));
      expect(issue).toHaveBeenCalledTimes(1);
    });

    it("10 concurrent calls from 10 processes sharing Redis → exactly one issue call", async () => {
      let release;
      issue.mockImplementation(() => new Promise((r) => { release = () => r(okToken(1)); }));
      const managers = Array.from({ length: 10 }, () => make());
      const calls = managers.map((tm) => tm.getAccessToken(ctx()));
      for (let i = 0; i < 5; i += 1) await new Promise((r) => setImmediate(r));
      release();
      await expect(Promise.all(calls)).resolves.toEqual(Array(10).fill("ACCESS-TOKEN-1"));
      expect(issue).toHaveBeenCalledTimes(1);
      expect(redis.store.has(lockKey())).toBe(false);
    });

    it("a failed in-process flight is not cached: the next call tries again", async () => {
      issue.mockResolvedValueOnce(unavailable(503)).mockResolvedValueOnce(okToken(1));
      const tm = make();
      await expect(tm.getAccessToken(ctx())).rejects.toMatchObject({ code: "COURIER_UNAVAILABLE" });
      await expect(tm.getAccessToken(ctx())).resolves.toBe("ACCESS-TOKEN-1");
    });

    it("lock held by another worker → waits, then reads the token it saved", async () => {
      redis.store.set(lockKey(), { value: "other-worker", expiresAt: clock.t + 10000 });
      let polls = 0;
      const tm = make({
        sleep: async (ms) => {
          sleeps.push(ms);
          polls += 1;
          if (polls === 3) {
            const value = { accessToken: "ACCESS-TOKEN-2", refreshToken: "REFRESH-TOKEN-2", expiresAt: clock.t + EXPIRES_IN * 1000, issuedAt: clock.t };
            redis.store.set(tokenKey(), { value: JSON.stringify(value), expiresAt: null });
          }
        },
      });

      await expect(tm.getAccessToken(ctx())).resolves.toBe("ACCESS-TOKEN-2");
      expect(issue).not.toHaveBeenCalled();
      expect(polls).toBe(3);
      expect(redis.store.get(lockKey()).value).toBe("other-worker");
    });

    it("lock held and nothing saved within 5 s → COURIER_UNAVAILABLE", async () => {
      redis.store.set(lockKey(), { value: "other-worker", expiresAt: null });
      await expect(make().getAccessToken(ctx())).rejects.toMatchObject({ code: "COURIER_UNAVAILABLE" });
      expect(sleeps.reduce((a, b) => a + b, 0)).toBe(5000);
      expect(issue).not.toHaveBeenCalled();
    });

    it("lock held and the holder paused the credentials → COURIER_AUTH_FAILED after the wait", async () => {
      redis.store.set(lockKey(), { value: "other-worker", expiresAt: null });
      const tm = make({
        sleep: async () => {
          await pauseStore.setKeyPause("pathao", credHash(ctx()), { reason: "auth", until: clock.t + DAY });
        },
      });
      await expect(tm.getAccessToken(ctx())).rejects.toMatchObject({ code: "COURIER_AUTH_FAILED" });
    });

    it("lock held, no new token, old token still valid → uses the old token after the wait", async () => {
      issue.mockResolvedValueOnce(okToken(1));
      const tm = make();
      await tm.getAccessToken(ctx());
      clock.t += 4 * DAY + 1;
      redis.store.set(lockKey(), { value: "other-worker", expiresAt: null });
      await expect(tm.getAccessToken(ctx())).resolves.toBe("ACCESS-TOKEN-1");
      expect(issue).toHaveBeenCalledTimes(1);
    });
  });

  describe("Redis unavailable", () => {
    it("issues directly, never throws, and warns once", async () => {
      redis.failing = true;
      issue.mockResolvedValueOnce(okToken(1)).mockResolvedValueOnce(okToken(2));
      const tm = make();

      await expect(tm.getAccessToken(ctx())).resolves.toBe("ACCESS-TOKEN-1");
      await expect(tm.getAccessToken(ctx())).resolves.toBe("ACCESS-TOKEN-2");
      expect(issue.mock.calls.every(([a]) => a.grant === "password")).toBe(true);
      const warnings = logged.filter((args) => args[0] === "[Courier:pathao] token-cache unavailable");
      expect(warnings).toHaveLength(1);
    });

    it("Redis failing only on the lock still issues the token", async () => {
      const realSet = redis.set;
      redis.set = async (key, ...rest) => {
        if (key.includes("token-lock")) throw new Error("READONLY");
        return realSet(key, ...rest);
      };
      issue.mockResolvedValue(okToken(1));
      await expect(make().getAccessToken(ctx())).resolves.toBe("ACCESS-TOKEN-1");
      expect(cached()).toMatchObject({ accessToken: "ACCESS-TOKEN-1" });
    });

    it("Redis failing on the lock release does not throw", async () => {
      const realDel = redis.del;
      redis.del = async () => { throw new Error("down"); };
      issue.mockResolvedValue(okToken(1));
      await expect(make().getAccessToken(ctx())).resolves.toBe("ACCESS-TOKEN-1");
      redis.del = realDel;
    });

    it("works with no pauseStore", async () => {
      issue.mockResolvedValue(tokenFailed(401));
      const tm = make({ pauseStore: undefined });
      await expect(tm.getAccessToken(ctx())).rejects.toMatchObject({ code: "COURIER_AUTH_FAILED" });
    });
  });

  describe("invalidate", () => {
    it("drops the access token but keeps the refresh token for the next call", async () => {
      issue.mockResolvedValueOnce(okToken(1)).mockResolvedValueOnce(okToken(2));
      const tm = make();
      await tm.getAccessToken(ctx());
      clock.t += DAY;

      await tm.invalidate(ctx());
      expect(cached()).toMatchObject({ accessToken: null, refreshToken: "REFRESH-TOKEN-1" });
      // TTL still ends 30 days after the original expiry
      const set = redis.calls.filter((c) => c[0] === "set" && c[1] === tokenKey()).pop();
      expect(set.slice(2)).toEqual(["PX", EXPIRES_IN * 1000 + 30 * DAY - DAY]);

      await expect(tm.getAccessToken(ctx())).resolves.toBe("ACCESS-TOKEN-2");
      expect(issue.mock.calls[1][0]).toMatchObject({ grant: "refresh_token", refreshToken: "REFRESH-TOKEN-1" });
    });

    it("is a no-op with no cached token, bad credentials or Redis down", async () => {
      const tm = make();
      await expect(tm.invalidate(ctx())).resolves.toBeUndefined();
      await expect(tm.invalidate(ctx({ credentials: {} }))).resolves.toBeUndefined();
      redis.store.set(tokenKey(), { value: JSON.stringify({ accessToken: null, refreshToken: null, expiresAt: 0 }), expiresAt: null });
      await expect(tm.invalidate(ctx())).resolves.toBeUndefined();
      redis.failing = true;
      await expect(tm.invalidate(ctx())).resolves.toBeUndefined();
    });
  });

  describe("forget", () => {
    it("deletes the token and the pause for that tenant and hash", async () => {
      issue.mockResolvedValue(okToken(1));
      const tm = make();
      await tm.getAccessToken(ctx());
      const hash = credHash(ctx());
      await pauseStore.setKeyPause("pathao", hash, { reason: "auth", until: clock.t + DAY });

      await tm.forget("tenant-1", hash);

      expect(redis.store.has(tokenKey())).toBe(false);
      expect(await pauseStore.getKeyPause("pathao", hash)).toBeNull();
    });

    it("does not throw when Redis is down or no pauseStore is given", async () => {
      redis.failing = true;
      await expect(make().forget("tenant-1", "abc")).resolves.toBeUndefined();
      await expect(make({ pauseStore: undefined }).forget("tenant-1", "abc")).resolves.toBeUndefined();
    });
  });
});
