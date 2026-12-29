const nock = require("nock");
const cron = require("node-cron");
const { useIntegrationApp } = require("../setup/integration");
const { tenantFactory } = require("../factories");
const { runForTenant } = require("../../src/tenancy/context");
const settings = require("../../src/settings/settings.service");
const { TEST_BASE_URL, TEST_KEYS, loadFixture } = require("../fixtures/steadfast");
const { testRedis } = require("../helpers/redis");
const CourierIntegrationState = require("../../src/models/courierIntegrationState.model");
const state = require("../../src/service/couriers/courierIntegrationState.service");
const { createPauseStore } = require("../../src/service/couriers/courierPauseStore");
const courierEvents = require("../../src/service/couriers/courierEvents");
const { LOCK_KEY, probeProviderSuspension, scheduleProviderProbe } = require("../../src/jobs/courierProviderProbe.job");
const { useLogScan } = require("../helpers/pathaoLogScan");

// Pathao cases below: no Pathao secret or full phone number may reach the console
useLogScan();

const ORIGIN = new URL(TEST_BASE_URL).origin;
const P = "steadfast";
const HOUR_MS = 60 * 60 * 1000;

describe("courier integration state, pause logic and provider probe", () => {
  const ctx = useIntegrationApp();
  let A;
  let B;
  const inA = (fn) => runForTenant(A._id, fn);
  const inB = (fn) => runForTenant(B._id, fn);
  const pauseStore = createPauseStore();
  const spies = [];
  const spy = (obj, name) => {
    const s = jest.spyOn(obj, name);
    spies.push(s);
    return s;
  };

  const connect = async (tenant) => {
    await settings.updateSection(tenant._id, "steadfast", {
      enabled: true,
      baseUrl: TEST_BASE_URL,
      apiKey: TEST_KEYS.apiKey,
      secretKey: TEST_KEYS.secretKey,
    });
    settings.clearSettingsCache();
  };
  const suspend = () => pauseStore.setProviderSuspension(P, { message: "x", at: new Date() });

  beforeAll(() => {
    nock.disableNetConnect();
    nock.enableNetConnect(/127\.0\.0\.1|localhost/);
  });
  afterAll(() => nock.enableNetConnect());

  beforeEach(async () => {
    A = await tenantFactory.create({ slug: "shop-a" });
    B = await tenantFactory.create({ slug: "shop-b" });
    await connect(A);
    await CourierIntegrationState.init();
  });
  afterEach(() => {
    nock.cleanAll();
    // restoreAllMocks would also lift the harness's console silencing
    spies.forEach((spy) => spy.mockRestore());
    spies.length = 0;
    delete process.env.COURIER_PROBE_CRON;
  });

  describe("state", () => {
    it("1. returns the defaults and lets a call through", async () => {
      const s = await inA(() => state.getState(P));
      expect(s).toEqual({
        provider: P, authStatus: "unknown", lastAuthErrorAt: null, lastSuccessAt: null, lastWebhookAt: null,
        lastSignedWebhookAt: null, pausedUntil: null, pauseReason: null, consecutiveFailures: 0, lastError: null,
        lastWebhookError: null,
      });
      await expect(inA(() => state.assertCanCall(P))).resolves.toBeUndefined();
    });

    it("2. auth_failed refuses calls and shows in the health", async () => {
      await inA(() => state.recordAccountEvent(P, { type: "auth_failed" }));
      await expect(inA(() => state.assertCanCall(P))).rejects.toMatchObject({ code: "COURIER_AUTH_FAILED", statusCode: 502 });
      const health = state.toHealth(await inA(() => state.getState(P)));
      expect(health).toMatchObject({ authStatus: "failed", pauseReason: "auth", providerSuspended: null });
    });

    it("3. restricted refuses calls", async () => {
      await inA(() => state.recordAccountEvent(P, { type: "restricted" }));
      await expect(inA(() => state.assertCanCall(P))).rejects.toMatchObject({ code: "COURIER_ACCOUNT_RESTRICTED", statusCode: 502 });
    });

    it("4. a lockout refuses calls until it expires", async () => {
      const now = new Date();
      const until = new Date(now.getTime() + HOUR_MS);
      await inA(() => state.recordAccountEvent(P, { type: "lockout", until }, { now }));
      const err = await inA(() => state.assertCanCall(P, { now })).catch((e) => e);
      expect(err).toMatchObject({ code: "COURIER_RATE_LIMITED", statusCode: 503 });
      expect(err.data.retryAt).toBe(until.toISOString());
      const later = new Date(now.getTime() + 61 * 60 * 1000);
      await expect(inA(() => state.assertCanCall(P, { now: later }))).resolves.toBeUndefined();
      const s = await inA(() => state.getState(P));
      expect(state.toHealth(s, { now: later }).pausedUntil).toBeNull();
      expect(state.toHealth(s, { now }).pausedUntil).toBe(until.toISOString());
    });

    it("5. a success clears a lockout and is debounced", async () => {
      const now = new Date();
      await inA(() => state.recordAccountEvent(P, { type: "lockout", until: new Date(now.getTime() + HOUR_MS) }, { now }));
      const updateSpy = spy(CourierIntegrationState, "updateOne");
      await inA(() => state.recordSuccess(P, { now }));
      const s = await inA(() => state.getState(P));
      expect(s).toMatchObject({ authStatus: "ok", pausedUntil: null, pauseReason: null, consecutiveFailures: 0 });
      await inA(() => state.recordSuccess(P, { now: new Date(now.getTime() + 10000) }));
      expect(updateSpy).toHaveBeenCalledTimes(1);
    });

    it("5b. a success keeps a manual pause", async () => {
      const until = new Date(Date.now() + HOUR_MS);
      await inA(() => CourierIntegrationState.create({ provider: P, pausedUntil: until, pauseReason: "manual" }));
      await inA(() => state.recordSuccess(P));
      const s = await inA(() => state.getState(P));
      expect(s).toMatchObject({ authStatus: "ok", pauseReason: "manual" });
      expect(s.pausedUntil.toISOString()).toBe(until.toISOString());
    });

    it("6. new keys start clean", async () => {
      await inA(() => state.recordAccountEvent(P, { type: "auth_failed" }));
      await inA(() => state.resetForNewKeys(P));
      expect((await inA(() => state.getState(P))).authStatus).toBe("unknown");
      await expect(inA(() => state.assertCanCall(P))).resolves.toBeUndefined();
    });

    it("7. another store's failure does not leak", async () => {
      await inA(() => state.recordAccountEvent(P, { type: "auth_failed" }));
      expect((await inB(() => state.getState(P))).authStatus).toBe("unknown");
      await expect(inB(() => state.assertCanCall(P))).resolves.toBeUndefined();
    });

    it("8. two concurrent first events leave one document", async () => {
      await Promise.all([
        inA(() => state.recordAccountEvent(P, { type: "auth_failed" })),
        inA(() => state.recordAccountEvent(P, { type: "restricted" })),
      ]);
      expect(await CourierIntegrationState.collection.countDocuments({ tenantId: A._id })).toBe(1);
    });

    it("never throws when the write fails", async () => {
      const warn = console.warn;
      warn.mockClear();
      spy(CourierIntegrationState, "updateOne").mockRejectedValue(new Error("db down"));
      await expect(inA(() => state.recordAccountEvent(P, { type: "auth_failed" }))).resolves.toBeUndefined();
      expect(warn).toHaveBeenCalledWith("[Courier:state] write failed");
    });

    it("ignores an event type it does not know", async () => {
      const updateSpy = spy(CourierIntegrationState, "updateOne");
      await inA(() => state.recordAccountEvent(P, { type: "something_else" }));
      await inA(() => state.recordAccountEvent(P, undefined));
      expect(updateSpy).not.toHaveBeenCalled();
    });

    it("a duplicate-key loser on the first write retries as a plain update", async () => {
      const real = CourierIntegrationState.updateOne.bind(CourierIntegrationState);
      const updateSpy = spy(CourierIntegrationState, "updateOne");
      updateSpy.mockImplementationOnce(() => Promise.reject(Object.assign(new Error("dup"), { code: 11000 })));
      updateSpy.mockImplementation(real);
      await inA(() => state.recordAccountEvent(P, { type: "auth_failed" }));
      expect(updateSpy).toHaveBeenCalledTimes(2);
      expect(updateSpy.mock.calls[1][2]).toBeUndefined();
    });

    it("a failing success write never throws either", async () => {
      const warn = console.warn;
      warn.mockClear();
      spy(CourierIntegrationState, "findOne").mockImplementation(() => { throw new Error("db down"); });
      await expect(inA(() => state.recordSuccess(P))).resolves.toBeUndefined();
      expect(warn).toHaveBeenCalledWith("[Courier:state] write failed");
    });

    it("keeps a suspended event as the last error only", async () => {
      await inA(() => state.accountEventHandler(P)({ type: "suspended", message: "down" }));
      const s = await inA(() => state.getState(P));
      expect(s.lastError).toMatchObject({ code: "COURIER_SUSPENDED", message: "down" });
      expect(s.authStatus).toBe("unknown");
    });
  });

  describe("Pathao (texts from the provider)", () => {
    it("auth failed: 502 COURIER_AUTH_FAILED whose message starts \"Pathao refused the login\"", async () => {
      await inA(() => state.recordAccountEvent("pathao", { type: "auth_failed" }));
      const err = await inA(() => state.assertCanCall("pathao")).catch((e) => e);
      expect(err).toMatchObject({ code: "COURIER_AUTH_FAILED", statusCode: 502 });
      expect(err.message.startsWith("Pathao refused the login")).toBe(true);
      const s = await inA(() => state.getState("pathao"));
      expect(s.lastError).toMatchObject({ code: "COURIER_AUTH_FAILED", message: expect.stringMatching(/^Pathao refused the login/) });
      // Steadfast's own state is untouched
      await expect(inA(() => state.assertCanCall(P))).resolves.toBeUndefined();
    });

    it("restricted: 502 COURIER_ACCOUNT_RESTRICTED with Pathao's text", async () => {
      await inA(() => state.recordAccountEvent("pathao", { type: "restricted" }));
      await expect(inA(() => state.assertCanCall("pathao"))).rejects.toMatchObject({
        code: "COURIER_ACCOUNT_RESTRICTED", statusCode: 502, message: "Pathao has restricted this account.",
      });
    });

    it("lockout: stores pausedUntil and publishes integrationStatusPayload(\"pathao\", …)", async () => {
      const publish = spy(courierEvents, "publish").mockResolvedValue(true);
      const now = new Date();
      const until = new Date(now.getTime() + HOUR_MS);
      await inA(() => state.recordAccountEvent("pathao", { type: "lockout", until: until.toISOString() }, { now }));
      const s = await inA(() => state.getState("pathao"));
      expect(new Date(s.pausedUntil).toISOString()).toBe(until.toISOString());
      expect(s.pauseReason).toBe("lockout");
      const err = await inA(() => state.assertCanCall("pathao", { now })).catch((e) => e);
      expect(err).toMatchObject({ code: "COURIER_RATE_LIMITED", statusCode: 503, message: "Pathao is limiting requests for this account. Try again later." });
      expect(err.data.retryAt).toBe(until.toISOString());
      const calls = publish.mock.calls.filter((c) => c[1] === courierEvents.EVENTS.INTEGRATION_STATUS);
      expect(calls).toHaveLength(1);
      expect(calls[0][2]).toEqual(courierEvents.integrationStatusPayload("pathao", state.toHealth(s, { now })));
      expect(calls[0][2]).toMatchObject({ provider: "pathao", pauseReason: "lockout", pausedUntil: until.toISOString() });
    });

    it("Steadfast texts are byte-identical to before", async () => {
      await inA(() => state.recordAccountEvent(P, { type: "auth_failed" }));
      await expect(inA(() => state.assertCanCall(P))).rejects.toMatchObject({
        message: "Steadfast rejected the API key or secret key. Check both in Courier Settings, then test the connection.",
      });
      await inB(() => state.recordAccountEvent(P, { type: "restricted" }));
      await expect(inB(() => state.assertCanCall(P))).rejects.toMatchObject({
        message: "Your Steadfast account is inactive or its KYC needs to be submitted.",
      });
      await inA(() => CourierIntegrationState.updateOne({ provider: P }, { $set: { authStatus: "ok" } }));
      const now = new Date();
      await inA(() => state.recordAccountEvent(P, { type: "lockout", until: new Date(now.getTime() + HOUR_MS) }, { now }));
      await expect(inA(() => state.assertCanCall(P, { now }))).rejects.toMatchObject({
        message: "Steadfast has paused this key after too many attempts. Try again later.",
      });
    });

    it("an unknown provider is refused by the model", async () => {
      await expect(inA(() => CourierIntegrationState.create({ provider: "dhl" }))).rejects.toThrow(/provider/);
    });
  });

  describe("health publishes", () => {
    const statusPublishes = (publish) => publish.mock.calls.filter((c) => c[1] === courierEvents.EVENTS.INTEGRATION_STATUS);

    it("18. three 401 events in a row publish once; a changed pause reason publishes again", async () => {
      const publish = spy(courierEvents, "publish").mockResolvedValue(true);
      for (let i = 0; i < 3; i += 1) await inA(() => state.recordAccountEvent(P, { type: "auth_failed" }));
      expect(statusPublishes(publish)).toHaveLength(1);
      expect(statusPublishes(publish)[0][2]).toMatchObject({ provider: P, authStatus: "failed", pauseReason: "auth" });

      await inA(() => state.recordAccountEvent(P, { type: "restricted" }));
      expect(statusPublishes(publish)).toHaveLength(2);
      expect(statusPublishes(publish)[1][2]).toMatchObject({ authStatus: "restricted", pauseReason: "restricted" });
    });

    it("18b. each store has its own last value", async () => {
      await connect(B);
      const publish = spy(courierEvents, "publish").mockResolvedValue(true);
      await inA(() => state.recordAccountEvent(P, { type: "auth_failed" }));
      await inB(() => state.recordAccountEvent(P, { type: "auth_failed" }));
      expect(statusPublishes(publish)).toHaveLength(2);
    });

    it("18c. a failed publish is not remembered, so the next identical change is sent again", async () => {
      const publish = spy(courierEvents, "publish").mockResolvedValueOnce(false).mockResolvedValue(true);
      await inA(() => state.recordAccountEvent(P, { type: "auth_failed" }));
      await inA(() => state.recordAccountEvent(P, { type: "auth_failed" }));
      await inA(() => state.recordAccountEvent(P, { type: "auth_failed" }));
      expect(statusPublishes(publish)).toHaveLength(2);
    });

    it("18e. the last published health lives in Redis, shared by the API and the worker", async () => {
      const publish = spy(courierEvents, "publish").mockResolvedValue(true);
      const key = `p:courier:health-sig:${A._id}:${P}`;
      await inA(() => state.recordAccountEvent(P, { type: "auth_failed" }));
      expect(await testRedis().exists(key)).toBe(1);
      const ttl = await testRedis().ttl(key);
      expect(ttl).toBeGreaterThan(0);
      expect(await testRedis().get(key)).not.toMatch(/failed|auth/);
      // another process pushed a different health: the key now differs, so this process publishes again
      await testRedis().set(key, "other-process-value", "EX", 60);
      await inA(() => state.recordAccountEvent(P, { type: "auth_failed" }));
      expect(statusPublishes(publish)).toHaveLength(2);
      // and the same health, now recorded by this very process, is skipped from Redis alone
      await inA(() => state.recordAccountEvent(P, { type: "auth_failed" }));
      expect(statusPublishes(publish)).toHaveLength(2);
      // a key that expired or was flushed means "unknown": publish
      await testRedis().del(key);
      await inA(() => state.recordAccountEvent(P, { type: "auth_failed" }));
      expect(statusPublishes(publish)).toHaveLength(3);
    });

    it("18f. a Redis error fails open: the health is published", async () => {
      const publish = spy(courierEvents, "publish").mockResolvedValue(true);
      spy(require("../../src/config/redis.config").cache, "get").mockRejectedValue(new Error("down"));
      spy(require("../../src/config/redis.config").cache, "set").mockRejectedValue(new Error("down"));
      await inA(() => state.recordAccountEvent(P, { type: "auth_failed" }));
      await inA(() => state.recordAccountEvent(P, { type: "auth_failed" }));
      expect(statusPublishes(publish)).toHaveLength(2);
    });

    it("18d. an alert change and a lifted suspension still publish; force re-sends an unchanged health", async () => {
      const publish = spy(courierEvents, "publish").mockResolvedValue(true);
      await inA(() => state.publishHealth(P));
      await inA(() => state.publishHealth(P));
      expect(statusPublishes(publish)).toHaveLength(1);
      await inA(() => state.setAlert(P, "WEBHOOK_SILENT"));
      expect(statusPublishes(publish)).toHaveLength(2);
      expect(statusPublishes(publish)[1][2].alerts.map((a) => a.code)).toEqual(["WEBHOOK_SILENT"]);
      await inA(() => state.publishHealth(P, { force: true }));
      expect(statusPublishes(publish)).toHaveLength(3);
    });
  });

  describe("provider probe", () => {
    const redis = () => testRedis();

    it("9. is idle without a suspension: no lock, no HTTP", async () => {
      const scope = nock(ORIGIN).get("/api/v1/ping").reply(200, loadFixture("ping").body);
      await expect(probeProviderSuspension()).resolves.toEqual({ result: "idle" });
      expect(await redis().exists(LOCK_KEY)).toBe(0);
      expect(scope.isDone()).toBe(false);
      expect(nock.pendingMocks()).toHaveLength(1);
    });

    it("10. clears the suspension when Steadfast answers", async () => {
      await suspend();
      nock(ORIGIN).get("/api/v1/ping").reply(200, loadFixture("ping").body);
      nock(ORIGIN).get("/api/v1/get_balance").reply(200, loadFixture("balance").body);
      await expect(probeProviderSuspension()).resolves.toEqual({ result: "cleared" });
      expect(await pauseStore.getProviderSuspension(P)).toBeNull();
      const ttl = await redis().ttl(LOCK_KEY);
      expect(ttl).toBeGreaterThan(0);
      expect(ttl).toBeLessThanOrEqual(540);
    });

    it("11. a second probe in the same slot is locked out", async () => {
      await suspend();
      nock(ORIGIN).get("/api/v1/ping").reply(200, loadFixture("ping").body);
      nock(ORIGIN).get("/api/v1/get_balance").reply(503, loadFixture("create_order.suspended").body);
      await probeProviderSuspension();
      nock.cleanAll();
      await expect(probeProviderSuspension()).resolves.toEqual({ result: "locked" });
    });

    it("12. stays suspended while Steadfast still says so", async () => {
      await suspend();
      nock(ORIGIN).get("/api/v1/ping").reply(200, loadFixture("ping").body);
      nock(ORIGIN).get("/api/v1/get_balance").reply(503, loadFixture("create_order.suspended").body);
      await expect(probeProviderSuspension()).resolves.toEqual({ result: "still_suspended" });
      expect(await pauseStore.getProviderSuspension(P)).not.toBeNull();
    });

    it("13. skips a store whose keys already failed", async () => {
      await suspend();
      await inA(() => state.recordAccountEvent(P, { type: "auth_failed" }));
      const scope = nock(ORIGIN).get("/api/v1/ping").reply(200, loadFixture("ping").body);
      await expect(probeProviderSuspension()).resolves.toEqual({ result: "no_tenant" });
      expect(scope.isDone()).toBe(false);
    });

    it("15. a store that throws does not stop a later store from clearing the suspension", async () => {
      await connect(B);
      await suspend();
      // The first store's settings read blows up; the run must go on to the next store
      spy(settings, "getSettings").mockRejectedValueOnce(new Error("boom"));
      const warn = spy(console, "warn").mockImplementation(() => {});
      nock(ORIGIN).get("/api/v1/ping").reply(200, loadFixture("ping").body);
      nock(ORIGIN).get("/api/v1/get_balance").reply(200, loadFixture("balance").body);
      await expect(probeProviderSuspension()).resolves.toEqual({ result: "cleared" });
      expect(await pauseStore.getProviderSuspension(P)).toBeNull();
      expect(warn).toHaveBeenCalledWith("[Courier:probe] tenant failed");
      warn.mock.calls.flat().forEach((arg) => expect(typeof arg).toBe("string"));
    });

    it("16. stores skipped before any call do not use up the probe budget", async () => {
      await suspend();
      await inA(() => state.recordAccountEvent(P, { type: "auth_failed" }));
      await connect(B);
      await inB(() => state.recordAccountEvent(P, { type: "restricted" }));
      const C = await tenantFactory.create({ slug: "shop-c" });
      await connect(C);
      await runForTenant(C._id, () => state.recordAccountEvent(P, { type: "auth_failed" }));
      const D = await tenantFactory.create({ slug: "shop-d" });
      await connect(D);
      nock(ORIGIN).get("/api/v1/ping").reply(200, loadFixture("ping").body);
      nock(ORIGIN).get("/api/v1/get_balance").reply(200, loadFixture("balance").body);
      await expect(probeProviderSuspension({ maxTenants: 1 })).resolves.toEqual({ result: "cleared" });
      expect(await pauseStore.getProviderSuspension(P)).toBeNull();
    });

    it("17. a 401 during the probe is recorded on the store, so it is not picked again", async () => {
      await suspend();
      // The client logs the 401 itself (fixed format); keep the test output quiet
      spy(console, "warn").mockImplementation(() => {});
      nock(ORIGIN).get("/api/v1/ping").reply(loadFixture("create_order.401").httpStatus, loadFixture("create_order.401").body);
      await probeProviderSuspension();
      const s = await inA(() => state.getState(P));
      expect(s.authStatus).toBe("failed");
    });

    describe("probe budget", () => {
      const fake = (replies) => {
        const calls = { ping: 0, balance: 0 };
        const factory = () => ({
          ping: async () => replies[calls.ping++] ?? { ok: true },
          getBalance: async () => {
            calls.balance += 1;
            return { ok: true };
          },
        });
        return { calls, factory };
      };
      const timeout = { ok: false, error: { code: "COURIER_UNAVAILABLE" } };
      const unauthorized = { ok: false, error: { code: "COURIER_AUTH_FAILED" } };
      const real = () => createPauseStore();

      beforeEach(async () => {
        for (const slug of ["shop-c", "shop-d"]) await connect(await tenantFactory.create({ slug }));
        await connect(B);
        await suspend();
      });

      it("19. two ping timeouts do not use the budget, so a third store is still probed", async () => {
        const { calls, factory } = fake([timeout, timeout]);
        await expect(
          probeProviderSuspension({ pauseStore: real(), clientFactory: factory, maxTenants: 2, redis: testRedis() }),
        ).resolves.toEqual({ result: "cleared" });
        expect(calls.ping).toBe(3);
        expect(calls.balance).toBe(1);
      });

      it("19b. two 401s use it up, so the third store is not probed", async () => {
        const { calls, factory } = fake([unauthorized, unauthorized]);
        await expect(
          probeProviderSuspension({ pauseStore: real(), clientFactory: factory, maxTenants: 2, redis: testRedis() }),
        ).resolves.toEqual({ result: "no_tenant" });
        expect(calls.ping).toBe(2);
        expect(await pauseStore.getProviderSuspension(P)).not.toBeNull();
      });

      it("19c. a non-auth failure is still bounded: it cannot loop over every store forever", async () => {
        for (const slug of ["e", "f", "g", "h", "i", "j", "k", "l"]) await connect(await tenantFactory.create({ slug: `shop-${slug}` }));
        const { calls, factory } = fake(Array(40).fill(timeout));
        await probeProviderSuspension({ pauseStore: real(), clientFactory: factory, maxTenants: 2, redis: testRedis() });
        expect(calls.ping).toBeLessThanOrEqual(10);
        expect(calls.ping).toBeGreaterThan(2);
      });

      it("19d. a failing balance call is judged by its code the same way", async () => {
        const calls = { ping: 0 };
        const factory = () => ({
          ping: async () => ({ ok: true, n: (calls.ping += 1) }),
          getBalance: async () => (calls.ping <= 2 ? timeout : { ok: true }),
        });
        await expect(
          probeProviderSuspension({ pauseStore: real(), clientFactory: factory, maxTenants: 1, redis: testRedis() }),
        ).resolves.toEqual({ result: "cleared" });
        expect(calls.ping).toBe(3);
      });
    });

    it("14. the schedule honours COURIER_PROBE_CRON", () => {
      const schedule = spy(cron, "schedule").mockReturnValue({});
      process.env.COURIER_PROBE_CRON = "off";
      scheduleProviderProbe();
      expect(schedule).not.toHaveBeenCalled();
      delete process.env.COURIER_PROBE_CRON;
      scheduleProviderProbe();
      expect(schedule).toHaveBeenCalledWith("*/10 * * * *", expect.any(Function), { timezone: "Asia/Dhaka" });
    });
  });
});
