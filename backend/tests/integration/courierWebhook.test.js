const crypto = require("crypto");
const request = require("supertest");
const { useIntegrationApp } = require("../setup/integration");
const { api } = require("../helpers/api");
const { createUserIn, tokenFor } = require("../helpers/auth");
const { tenantFactory } = require("../factories");
const { signWebhook, webhookHeaders, loadWebhookFixture, DEFAULT_TOKEN } = require("../helpers/webhook");
const settings = require("../../src/settings/settings.service");
const { runForTenant } = require("../../src/tenancy/context");
const CourierWebhookEvent = require("../../src/models/courierWebhookEvent.model");
const CourierIntegrationState = require("../../src/models/courierIntegrationState.model");
const { auditQueue } = require("../../src/queues/audit.queue");
const { eventually } = require("../helpers/wait");
const { courierQueue, webhookJobId } = require("../../src/queues/courier.queue");

// W1 (ADR-017): the signed Steadfast webhook receiver, and S4 token rotation. Only placeholder
// tokens live here; the last test proves none of them (or a signature) reaches a log line.
describe("Steadfast webhook receiver (W1) and token rotation (S4)", () => {
  const ctx = useIntegrationApp();
  let tenant;
  let other;
  let owner;
  let add;
  const sentSignatures = [];
  const logged = [];

  const configure = (t, extra = {}) =>
    settings.updateSection(t._id, "steadfast", {
      enabled: true, apiKey: "seller-api-key-0001", secretKey: "seller-secret-0002",
      courierV2: true, webhookToken: DEFAULT_TOKEN, ...extra,
    });

  beforeEach(async () => {
    tenant = await tenantFactory.create({ slug: "couriershop" });
    other = await tenantFactory.create({ slug: "othershop" });
    owner = await createUserIn(tenant, { owner: true });
    await configure(tenant);
    await configure(other, { webhookToken: "other-webhook-token" });
    add = jest.spyOn(courierQueue, "add").mockResolvedValue({ id: "job" });
  });

  afterEach(() => {
    for (const m of [console.log, console.error, console.warn, console.info]) {
      for (const call of m.mock?.calls || []) logged.push(JSON.stringify(call, (k, v) => (v instanceof Error ? `${v.name}:${v.message}` : v)));
    }
    add.mockRestore();
    jest.restoreAllMocks();
    jest.spyOn(console, "log").mockImplementation(() => {});
    jest.spyOn(console, "error").mockImplementation(() => {});
    jest.spyOn(console, "warn").mockImplementation(() => {});
  });

  const url = (t = tenant) => `/api/v1/hooks/steadfast/${t.webhookKey}`;
  const post = (raw, headers, t = tenant) => {
    if (headers["x-signature"]) sentSignatures.push(headers["x-signature"]);
    return request(ctx.server).post(url(t)).set(headers).send(raw);
  };
  const signed = (raw, opts) => post(raw, webhookHeaders(raw, opts));
  const events = (t = tenant) => runForTenant(t._id, () => CourierWebhookEvent.find().sort({ receivedAt: 1 }).lean());
  const state = (t = tenant) => runForTenant(t._id, () => CourierIntegrationState.findOne({ provider: "steadfast" }).lean());
  const delivery = loadWebhookFixture("delivery_status").raw;
  // The failure budget counts per clock minute: start a burst early enough to finish inside one
  const awayFromMinuteEdge = async () => {
    const into = Date.now() % 60000;
    if (into > 45000) await new Promise((resolve) => setTimeout(resolve, 60000 - into + 50));
  };

  it("1. a signed delivery_status is stored with allowlisted headers, enqueued, and marks lastSignedWebhookAt", async () => {
    const res = await signed(delivery).expect(200);
    expect(res.body).toEqual({ status: "success" });
    const rows = await events();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ provider: "steadfast", authOk: true, signatureOk: true, parsed: { notificationType: "delivery_status", consignmentId: "12345" } });
    expect(rows[0].body.consignment_id).toBe(12345);
    expect(Object.keys(rows[0].headers).sort()).toEqual(["content-length", "content-type", "idempotency-key", "user-agent"]);
    expect(JSON.stringify(rows[0])).not.toContain(DEFAULT_TOKEN);
    expect(JSON.stringify(rows[0])).not.toContain(signWebhook(delivery));
    expect(add).toHaveBeenCalledTimes(1);
    expect(add.mock.calls[0][0]).toBe("webhook");
    expect(add.mock.calls[0][2].jobId).toBe(`webhook-${rows[0]._id}`);
    expect(add.mock.calls[0][2].jobId).not.toContain(":");
    expect(webhookJobId("abc")).toBe("webhook-abc");
    const st = await state();
    expect(st.lastSignedWebhookAt).toBeTruthy();
    expect(st.lastWebhookAt).toBeTruthy();
  });

  it("2. a wrong Bearer, a missing signature and a wrong signature all get 401; unauthorized rows are one per minute", async () => {
    const badBearer = webhookHeaders(delivery, { token: "not-the-token" });
    for (let i = 0; i < 3; i += 1) {
      const res = await post(delivery, { ...badBearer, "idempotency-key": `k${i}` }).expect(401);
      expect(res.body).toEqual({ status: "error", message: "Unauthorized" });
    }
    const rows = await events();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ result: "unauthorized", authOk: false, signatureOk: null, body: null });
    expect(rows[0].dedupeKey).toBe(`unauth:${crypto.createHash("sha256").update(delivery).digest("hex")}`);

    await signed(delivery, { signature: "" }).expect(401);
    await signed(delivery, { signature: "ab".repeat(32) }).expect(401);
    expect(add).not.toHaveBeenCalled();
    expect(await state()).toBeFalsy();
  });

  it("3. the previous token passes within 48 h of the rotation and fails after", async () => {
    const rot = await api(ctx.server, { token: tokenFor(owner), tenant: "couriershop" })
      .post("/courier/settings/steadfast/webhook-token").expect(200);
    const fresh = rot.body.data.token;
    await signed(delivery, { token: fresh, idempotencyKey: "n1" }).expect(200);
    await signed(delivery, { token: DEFAULT_TOKEN, idempotencyKey: "p1" }).expect(200);

    // An internal field (F10): only code writes it, through internalValues
    await settings.updateSection(tenant._id, "steadfast", {}, { internalValues: { webhookTokenRotatedAt: new Date(Date.now() - 49 * 3600000).toISOString() } });
    await signed(delivery, { token: DEFAULT_TOKEN, idempotencyKey: "p2" }).expect(401);
    await signed(delivery, { token: fresh, idempotencyKey: "n2" }).expect(200);
  });

  it("4. the HMAC covers the bytes: a pretty-printed body signed over the compact form is 401", async () => {
    const pretty = JSON.stringify(JSON.parse(delivery), null, 2);
    await post(pretty, webhookHeaders(delivery)).expect(401);
    expect(add).not.toHaveBeenCalled();
    expect((await events()).filter((e) => e.result !== "unauthorized")).toHaveLength(0);
  });

  it("5. Steadfast's three attempts make one row and one job; without a key the body hash dedupes", async () => {
    for (let i = 0; i < 3; i += 1) await signed(delivery, { idempotencyKey: "same-key" }).expect(200);
    let rows = await events();
    expect(rows).toHaveLength(1);
    expect(rows[0].dedupeKey).toBe("steadfast:same-key");
    expect(add).toHaveBeenCalledTimes(1);

    const other2 = JSON.stringify({ notification_type: "delivery_status", consignment_id: 99, status: "pending" });
    const headers = webhookHeaders(other2);
    delete headers["idempotency-key"];
    await post(other2, headers).expect(200);
    await post(other2, headers).expect(200);
    rows = await events();
    expect(rows).toHaveLength(2);
    expect(rows[1].dedupeKey).toBe(`steadfast:sha256:${crypto.createHash("sha256").update(other2).digest("hex")}`);
    expect(add).toHaveBeenCalledTimes(2);
  });

  it("6. a queue that never answers still gets 200 under 2 s, the event stays unprocessed and one fixed warning is logged", async () => {
    add.mockImplementation(() => new Promise(() => {}));
    const warn = console.warn;
    const started = Date.now();
    await signed(delivery).expect(200);
    expect(Date.now() - started).toBeLessThan(2000);
    const rows = await events();
    expect(rows).toHaveLength(1);
    expect(rows[0].processedAt).toBeNull();
    const lines = warn.mock.calls.map((c) => String(c[0])).filter((l) => l.includes("[Courier:webhook]"));
    expect(lines).toEqual(["[Courier:webhook] enqueue failed or timed out"]);

    add.mockResolvedValue({ id: "job" });
    const t0 = Date.now();
    await signed(delivery, { idempotencyKey: "fast" }).expect(200);
    expect(Date.now() - t0).toBeLessThan(1000);
  });

  it("7. a Mongo write failure answers 503 and enqueues nothing", async () => {
    jest.spyOn(CourierWebhookEvent, "create").mockRejectedValueOnce(new Error("mongo down"));
    const res = await signed(delivery).expect(503);
    expect(res.body).toEqual({ status: "error" });
    expect(add).not.toHaveBeenCalled();
  });

  it("8. not-JSON is stored as unrecognised and processed; an unknown type is stored and enqueued", async () => {
    await signed("not json", { idempotencyKey: "nj" }).expect(200);
    const unknown = loadWebhookFixture("unknown_type").raw;
    await signed(unknown, { idempotencyKey: "uk" }).expect(200);
    const rows = await events();
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ result: "unrecognised", body: null, parsed: { notificationType: null } });
    expect(rows[0].processedAt).toBeTruthy();
    expect(rows[1].processedAt).toBeNull();
    expect(add).toHaveBeenCalledTimes(1);
    expect(add.mock.calls[0][2].jobId).toBe(`webhook-${rows[1]._id}`);
  });

  it("9. a body over 64 KB is 413 and not stored; the 121st request in a minute is 429", async () => {
    const big = JSON.stringify({ notification_type: "delivery_status", pad: "x".repeat(70 * 1024) });
    await signed(big).expect(413);
    expect(await events()).toHaveLength(0);

    await awayFromMinuteEdge();
    const bad = webhookHeaders(delivery, { token: "nope" });
    let last;
    for (let i = 0; i < 121; i += 1) last = await post(delivery, bad);
    expect(last.status).toBe(429);
  });

  it("10. flag off: the legacy Bearer-only handler runs, stores no event, answers bad JSON with 400", async () => {
    await settings.updateSection(tenant._id, "steadfast", { courierV2: false });
    const body = JSON.stringify({ consignment_id: "none", status: "delivered" });
    await request(ctx.server).post(url()).set("content-type", "application/json")
      .set("authorization", `Bearer ${DEFAULT_TOKEN}`).send(body).expect(200);
    await request(ctx.server).post(url()).set("content-type", "application/json")
      .set("authorization", "Bearer wrong").send(body).expect(401);
    const res = await request(ctx.server).post(url()).set("content-type", "application/json")
      .set("authorization", `Bearer ${DEFAULT_TOKEN}`).send("{broken").expect(400);
    expect(res.body).toEqual({ status: "error", message: "Invalid JSON" });
    expect(await events()).toHaveLength(0);
    expect(add).not.toHaveBeenCalled();
  });

  it("11. tenant isolation: A's key with a body signed by B's token is 401; A's events are not in B", async () => {
    await post(delivery, webhookHeaders(delivery, { token: "other-webhook-token" })).expect(401);
    await signed(delivery).expect(200);
    expect((await events()).filter((e) => e.result !== "unauthorized")).toHaveLength(1);
    expect(await events(other)).toHaveLength(0);
  });

  it("13. S4: the owner gets a one-time 43-char token; S1 shows the masked token and the URL; others are refused", async () => {
    const as = (user = owner, slug = "couriershop") => api(ctx.server, { token: tokenFor(user), tenant: slug });
    const res = await as().post("/courier/settings/steadfast/webhook-token").expect(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    const { token, previousValidUntil } = res.body.data;
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(previousValidUntil).toBeTruthy();

    const view = await as().get("/courier/settings/steadfast").expect(200);
    expect(view.body.data.webhookToken).toMatchObject({ isSet: true, last4: token.slice(-4) });
    expect(view.body.data.webhookUrl.endsWith(`/hooks/steadfast/${tenant.webhookKey}`)).toBe(true);
    expect(JSON.stringify(view.body)).not.toContain(token);

    const second = await as().post("/courier/settings/steadfast/webhook-token").expect(200);
    expect(second.body.data.token).not.toBe(token);

    const viewer = await createUserIn(tenant, { grants: { "courier-merchant": ["view"] } });
    await as(viewer).post("/courier/settings/steadfast/webhook-token").expect(403);
    await as().patch("/courier/settings/steadfast").send({ webhookToken: "mine" }).expect(403);
    await as().patch("/courier/settings/steadfast").send({ webhookTokenPrevious: "mine" }).expect(403);

    await eventually(async () => {
      const jobs = (await auditQueue.getJobs(["waiting", "delayed", "active", "completed", "failed"]))
        .filter((j) => j.data.entity?.type === "courier-settings");
      expect(jobs).toHaveLength(2);
      for (const job of jobs) expect([...job.data.changes[0].after]).toEqual(["steadfast.webhookToken"]);
      const text = JSON.stringify(jobs.map((j) => j.data));
      expect(text).not.toContain(token);
      expect(text).not.toContain(second.body.data.token);
    });

    await settings.updateSection(tenant._id, "steadfast", { courierV2: false });
    await as().post("/courier/settings/steadfast/webhook-token").expect(404);
  });

  it("15. a first rotation with no earlier token gives previousValidUntil null and no previous token", async () => {
    await settings.updateSection(tenant._id, "steadfast", { webhookToken: null });
    const res = await api(ctx.server, { token: tokenFor(owner), tenant: "couriershop" })
      .post("/courier/settings/steadfast/webhook-token").expect(200);
    expect(res.body.data.previousValidUntil).toBeNull();
    expect(res.body.data.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const stored = (await settings.getSettings(tenant._id)).steadfast;
    expect(stored.webhookToken).toBe(res.body.data.token);
    expect(stored.webhookTokenPrevious || null).toBeNull();
    await signed(delivery, { token: res.body.data.token }).expect(200);
  });

  it("16. a body already parsed upstream (F12) is 401 for a v2 store and stores no event", async () => {
    const express = require("express");
    const app = express();
    app.use(express.json());
    app.use("/api/v1/hooks", require("../../src/routes/api/hooks.api"));
    const headers = webhookHeaders(delivery);
    await request(app).post(url()).set(headers).send(delivery).expect(401);
    expect((await events()).filter((e) => e.result !== "unauthorized")).toHaveLength(0);
    expect(add).not.toHaveBeenCalled();
  });

  it("17. a Redis that never answers does not slow the 401", async () => {
    const { cache } = require("../../src/config/redis.config");
    jest.spyOn(cache, "set").mockImplementation(() => new Promise(() => {}));
    const t0 = Date.now();
    await post(delivery, webhookHeaders(delivery, { token: "nope" })).expect(401);
    expect(Date.now() - t0).toBeLessThan(1000);
    expect(await events()).toHaveLength(0);
  });

  it("14. an unknown key is 404; a disabled Steadfast is 401", async () => {
    await request(ctx.server).post("/api/v1/hooks/steadfast/not-a-key").set(webhookHeaders(delivery)).send(delivery).expect(404);
    await settings.updateSection(tenant._id, "steadfast", { enabled: false });
    await signed(delivery).expect(401);
    expect(add).not.toHaveBeenCalled();
  });

  describe("Sprint 6 T4: limits on Redis", () => {
    const signedTo = (t, token, key) => {
      const headers = webhookHeaders(delivery, { token, idempotencyKey: key });
      sentSignatures.push(headers["x-signature"]);
      return request(ctx.server).post(url(t)).set(headers).send(delivery);
    };

    it("T4-2. 130 wrong-Bearer requests: 120 answer 401, the rest 429 with nothing stored; signed deliveries still pass", async () => {
      await awayFromMinuteEdge();
      const bad = webhookHeaders(delivery, { token: "not-the-token" });
      const statuses = [];
      for (let i = 0; i < 130; i += 1) {
        statuses.push((await post(delivery, { ...bad, "idempotency-key": `bad-${i}` })).status);
        if (i % 26 === 0) await signedTo(tenant, DEFAULT_TOKEN, `good-${i}`).expect(200);
      }
      expect(statuses.slice(0, 120).every((s) => s === 401)).toBe(true);
      expect(statuses.slice(120).every((s) => s === 429)).toBe(true);
      const last = await post(delivery, { ...bad, "idempotency-key": "bad-last" }).expect(429);
      expect(last.body).toEqual({ status: "error", message: "Too many requests" });
      const rows = await events();
      // one unauthorized row a minute (as before), and the five signed ones
      expect(rows.filter((r) => r.result === "unauthorized")).toHaveLength(1);
      expect(rows.filter((r) => r.authOk === true)).toHaveLength(5);
      expect(add).toHaveBeenCalledTimes(5);
    }, 90000);

    const unknownKey = (key) => request(ctx.server).post(`/api/v1/hooks/steadfast/${key}`).set(webhookHeaders(delivery)).send(delivery);

    it("I3. (final review) unknown keys from one IP hit a per-IP limit: 404s up to it, then 429; signed deliveries and a known store's 401s are not counted", async () => {
      process.env.COURIER_WEBHOOK_UNKNOWN_PER_IP = "10";
      // Valid stores' deliveries do not use up the IP's budget
      for (let i = 0; i < 15; i += 1) await signedTo(tenant, DEFAULT_TOKEN, `ok-${i}`).expect(200);
      // Nor do a known store's failed checks (they have the per-store failure budget)
      await post(delivery, webhookHeaders(delivery, { token: "not-the-token" })).expect(401);

      const statuses = [];
      for (let i = 0; i < 15; i += 1) statuses.push((await unknownKey(`no-such-key-${i}`)).status);
      expect(statuses.slice(0, 10).every((s) => s === 404)).toBe(true);
      expect(statuses.slice(10).every((s) => s === 429)).toBe(true);
      const limited = await unknownKey("no-such-key-x").expect(429);
      expect(limited.body).toEqual({ status: "error", message: "Too many requests" });
    }, 60000);

    it("N1. (final re-review) an IP that used up the unknown-key budget still gets 200 for a valid store's signed delivery", async () => {
      process.env.COURIER_WEBHOOK_UNKNOWN_PER_IP = "5";
      const statuses = [];
      for (let i = 0; i < 6; i += 1) statuses.push((await unknownKey(`gone-${i}`)).status);
      expect(statuses).toEqual([404, 404, 404, 404, 404, 429]);
      await signedTo(tenant, DEFAULT_TOKEN, "after-unknown").expect(200);
      await signedTo(other, "other-webhook-token", "after-unknown-2").expect(200);
      expect(add).toHaveBeenCalledTimes(2);
    });

    it("N1b. a cancelled store's key counts as unknown (404, then 429); a live store's key never touches the counter", async () => {
      process.env.COURIER_WEBHOOK_UNKNOWN_PER_IP = "2";
      const rateLimits = require("../../src/middleware/rateLimit.middleware");
      const budget = jest.spyOn(rateLimits, "unknownKeyBudget");
      // A known store's 200 and 401 do not call the budget at all
      await signedTo(tenant, DEFAULT_TOKEN, "live-1").expect(200);
      await post(delivery, webhookHeaders(delivery, { token: "not-the-token" })).expect(401);
      expect(budget).not.toHaveBeenCalled();

      const Tenant = require("../../src/models/platform/tenant.model");
      await Tenant.updateOne({ _id: other._id }, { $set: { status: "cancelled" } });
      const statuses = [];
      for (let i = 0; i < 3; i += 1) statuses.push((await signedTo(other, "other-webhook-token", `c-${i}`)).status);
      expect(statuses).toEqual([404, 404, 429]);
      expect(budget).toHaveBeenCalledTimes(3);
      // the live store still delivers from the same IP
      await signedTo(tenant, DEFAULT_TOKEN, "live-2").expect(200);
    });

    it("N1c. with Redis not ready the unknown-key budget fails open: unknown keys keep answering 404", async () => {
      process.env.COURIER_WEBHOOK_UNKNOWN_PER_IP = "1";
      const { cache } = require("../../src/config/redis.config");
      const eval_ = jest.spyOn(cache, "eval");
      const original = cache.status;
      const statuses = [];
      cache.status = "reconnecting";
      try {
        for (let i = 0; i < 4; i += 1) statuses.push((await unknownKey(`down-${i}`)).status);
      } finally {
        cache.status = original;
      }
      expect(statuses).toEqual([404, 404, 404, 404]);
      expect(eval_).not.toHaveBeenCalled();
    });

    it("T4-2b. (fix I1) 1,250 wrong-Bearer requests in a minute do not use up the ceiling: a signed delivery still gets 200", async () => {
      const bad = webhookHeaders(delivery, { token: "not-the-token" });
      const statuses = new Set();
      for (let i = 0; i < 1250; i += 1) statuses.add((await post(delivery, { ...bad, "idempotency-key": `flood-${i}` })).status);
      expect([...statuses].sort()).toEqual([401, 429]);
      await signedTo(tenant, DEFAULT_TOKEN, "after-flood").expect(200);
      expect((await events()).filter((r) => r.authOk === true)).toHaveLength(1);
    }, 120000);

    it("T4-4b. (fix M2) a flag-off store's legacy hook keeps a per-IP limit at the global numbers", async () => {
      await settings.updateSection(tenant._id, "steadfast", { courierV2: false });
      process.env.RATE_LIMIT_MAX = "5";
      const body = JSON.stringify({ consignment_id: "none", status: "delivered" });
      const legacy = (token) => request(ctx.server).post(url()).set("content-type", "application/json").set("authorization", `Bearer ${token}`).send(body);
      for (let i = 0; i < 3; i += 1) await legacy("wrong").expect(401);
      await legacy(DEFAULT_TOKEN).expect(200);
      await legacy(DEFAULT_TOKEN).expect(200);
      const limited = await legacy(DEFAULT_TOKEN).expect(429);
      expect(JSON.stringify(limited.body)).not.toContain(DEFAULT_TOKEN);
      // a courierV2 store on the same IP is not held back by it
      await signedTo(other, "other-webhook-token", "v2-ok").expect(200);
    });

    it("T4-4c. a failing legacy limiter is a server error through the error handler, not a pass", async () => {
      await settings.updateSection(tenant._id, "steadfast", { courierV2: false });
      const rateLimits = require("../../src/middleware/rateLimit.middleware");
      jest.spyOn(rateLimits, "legacySteadfastHookLimiter").mockImplementation(async (req, res, next) => next(new Error("store down")));
      const res = await request(ctx.server).post(url()).set("content-type", "application/json")
        .set("authorization", `Bearer ${DEFAULT_TOKEN}`).send(JSON.stringify({ consignment_id: "none" }));
      expect(res.status).toBeGreaterThanOrEqual(500);
      expect(JSON.stringify(res.body)).not.toContain(DEFAULT_TOKEN);
    });

    it("T4-3. the ceiling counts signed deliveries too: the 21st and later get 429; another store's key is separate", async () => {
      process.env.COURIER_WEBHOOK_CEILING_PER_MIN = "20";
      const statuses = [];
      for (let i = 0; i < 1201; i += 1) statuses.push((await signedTo(tenant, DEFAULT_TOKEN, `c-${i}`)).status);
      expect(statuses.slice(0, 20).every((s) => s === 200)).toBe(true);
      expect(statuses.slice(20).every((s) => s === 429)).toBe(true);
      expect((await events()).filter((r) => r.authOk === true)).toHaveLength(20);
      await signedTo(other, "other-webhook-token", "b-1").expect(200);
      expect(await events(other)).toHaveLength(1);
    }, 90000);

    it("T4-4. 70 deliveries from one IP across two stores skip the global limiter; other routes and the Pathao hook do not", async () => {
      process.env.RATE_LIMIT_MAX = "50";
      for (let i = 0; i < 35; i += 1) {
        await signedTo(tenant, DEFAULT_TOKEN, `ga-${i}`).expect(200);
        await signedTo(other, "other-webhook-token", `gb-${i}`).expect(200);
      }
      let status = 0;
      for (let i = 0; i < 60 && status !== 429; i += 1) status = (await request(ctx.server).get("/api/v1/no-such-route")).status;
      expect(status).toBe(429);
      // F11: the Pathao webhook (and the payment callbacks) keep the global limit
      await request(ctx.server).post(`/api/v1/hooks/pathao/${tenant.webhookKey}`).send({}).expect(429);
      // the Steadfast hook still answers
      await signedTo(tenant, DEFAULT_TOKEN, "ga-after").expect(200);
    }, 90000);

    it("T4-5. a Redis error in the failure budget fails open: a bad request still gets 401, no throw, fixed warning only", async () => {
      const { cache } = require("../../src/config/redis.config");
      // Both the ceiling store and the failure budget run one Lua script each (fix M1)
      const evalSpy = jest.spyOn(cache, "eval").mockRejectedValue(new Error("redis down test-webhook-token"));
      const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
      const res = await post(delivery, webhookHeaders(delivery, { token: "nope" })).expect(401);
      expect(res.body).toEqual({ status: "error", message: "Unauthorized" });
      expect(evalSpy.mock.calls.some((c) => /EXPIRE/.test(c[0]) && String(c[2]).startsWith("p:courier:hook-fail:"))).toBe(true);
      const lines = warn.mock.calls.map((c) => c.join(" "));
      expect(lines).toContain("[Courier:webhook] failure budget unavailable");
      for (const line of lines) expect(["[Courier:webhook] failure budget unavailable", "[RateLimit:redis] unavailable"]).toContain(line);
      expect(lines.join("\n")).not.toContain(DEFAULT_TOKEN);
      expect(lines.join("\n")).not.toContain("nope");
    });

    it("T4-10. the rotation time is internal: S4 stores it, settings readers do not show it", async () => {
      await api(ctx.server, { token: tokenFor(owner), tenant: "couriershop" }).post("/courier/settings/steadfast/webhook-token").expect(200);
      expect((await settings.getInternalValues(tenant._id, "steadfast")).webhookTokenRotatedAt).toEqual(expect.any(String));
      expect(Object.keys((await settings.getSettings(tenant._id)).steadfast)).not.toContain("webhookTokenRotatedAt");
      expect(Object.keys((await settings.getMaskedSettings(tenant._id)).steadfast)).not.toContain("webhookTokenRotatedAt");
    });
  });

  it("12. no log line holds a token or a signature", () => {
    const all = logged.join("\n");
    expect(all).not.toContain(DEFAULT_TOKEN);
    expect(all).not.toContain("other-webhook-token");
    for (const s of new Set(sentSignatures)) if (s) expect(all).not.toContain(s);
  });
});
