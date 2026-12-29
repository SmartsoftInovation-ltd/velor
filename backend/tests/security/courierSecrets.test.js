// Sprint 6 Task 17, cases 1-7: no secret leaves the courier code in a log line, a stored document,
// a queued job or an API answer (NFR-6, NFR-7, NFR-10, NFR-11, security-design T1-T5, T9, T11).
// Canary values are fakes made to be searched for; a failure names the canary, never prints it.
const util = require("util");
const mongoose = require("mongoose");
const nock = require("nock");
const request = require("supertest");
const { useIntegrationApp } = require("../setup/integration");
const { api } = require("../helpers/api");
const { createUserIn, tokenFor } = require("../helpers/auth");
const { setPlatformEnv, createPlatformUser } = require("../helpers/platform");
const { eventually } = require("../helpers/wait");
const { signWebhook } = require("../helpers/webhook");
const { testRedis } = require("../helpers/redis");
const { makeOrders } = require("../helpers/bulk");
const { bulkReply } = require("../helpers/bulk");
const { routeInventory } = require("../helpers/routeInventory");
const { signPlatformAccessToken } = require("../../src/utils/platformTokens");
const { runForTenant } = require("../../src/tenancy/context");
const { tenantJob } = require("../../src/tenancy/queue");
const settings = require("../../src/settings/settings.service");
const { TEST_BASE_URL, loadFixture, statusFixture } = require("../fixtures/steadfast");
const Order = require("../../src/models/order.model");
const Shipment = require("../../src/models/shipment.model");
const CourierIntegrationState = require("../../src/models/courierIntegrationState.model");
const CourierBatch = require("../../src/models/courierBatch.model");
const CourierApiLog = require("../../src/models/courierApiLog.model");
const CourierWebhookEvent = require("../../src/models/courierWebhookEvent.model");
const { maskBody } = require("../../src/service/couriers/courierLogs.service");
const { queuePrefix } = require("../../src/queues/prefix");
const { courierQueue, enqueueSync } = require("../../src/queues/courier.queue");
const { auditQueue } = require("../../src/queues/audit.queue");
const { processAuditJob } = require("../../src/workers/audit.worker");
const { startCourierWorker, processCourierJob } = require("../../src/workers/courier.worker");
const { runCourierHealth } = require("../../src/jobs/courierHealth.job");
const { runCourierNightly } = require("../../src/jobs/courierNightly.job");
const { runPollScheduler } = require("../../src/jobs/courierPollScheduler.job");
const {
  CANARY, seedCanaryStore, scanForCanaries, trackSignature, trackRotatedToken, routeSpecs, execute,
} = require("./canaries");

const ORIGIN = new URL(TEST_BASE_URL).origin;
const reply = (name) => {
  const f = loadFixture(name);
  return [f.httpStatus, f.body];
};
const ROUTE_SCOPE = /^\/api\/v1\/(courier|shipments|courier-finance|hooks\/steadfast|platform\/tenants\/:tenantId\/(courier|settings))/;

// A route that cannot be called safely goes here with the reason.
const SKIP = {
  "POST /api/v1/courier/steadfast-create-order": "410 placeholder, no auth",
  "POST /api/v1/courier/steadfast-bulk-create-orders": "410 placeholder, no auth",
  "POST /api/v1/courier-return/create-courier-return": "410 placeholder, no auth",
  "GET /api/v1/courier-return/get-all-courier-returns": "410 placeholder, no auth",
};

// The shipment screens carry the recipient's phone and address by design (the booking staff read
// them), and so does a payout's detail, which embeds the shipment each parcel matched; every other
// answer must not.
const RECIPIENT_ANSWERS = /^\/api\/v1\/(shipments(?!\/(counts|overview|health|batches))|courier-return|courier-finance\/steadfast\/payouts\/[^/]+$)/;

describe("courier secrets: logs, stored documents, queued jobs, answers", () => {
  const ctx = useIntegrationApp({
    clearAfterEach: false,
    awaitIndexes: ["Shipment", "ShipmentEvent", "CourierIntegrationState", "CourierWebhookEvent", "CourierBatch", "CourierPayout", "CourierApiLog", "CourierReturn"],
  });
  let S;
  let output = "";
  let jobs = [];
  let stdout;
  const stdoutChunks = [];
  const consoleSpies = [];

  const hookUrl = () => `/api/v1/hooks/steadfast/${S.webhookKey}`;
  const as = () => api(ctx.server, { token: S.token, tenant: S.slug });
  const inA = (fn) => runForTenant(S.tenant._id, fn);
  const captured = () => {
    const lines = consoleSpies.flatMap((spy) => spy.mock.calls.map((args) => args.map((a) => util.inspect(a, { depth: 8 })).join(" ")));
    return [...lines, ...stdoutChunks].join("\n");
  };
  const platformHeaders = async (role = "superadmin") => {
    setPlatformEnv();
    return { Authorization: `Bearer ${signPlatformAccessToken(await createPlatformUser({ role }))}` };
  };
  const postHook = (raw, { token = CANARY.webhookToken, signature, key = `k-${Math.random()}` } = {}) => {
    const sig = trackSignature(signature ?? signWebhook(raw, token));
    return request(ctx.server).post(hookUrl()).set({
      authorization: `Bearer ${token}`, "x-signature": sig, "idempotency-key": key, "content-type": "application/json", "user-agent": "Steadfast-Webhook/1.0",
    }).send(raw);
  };

  // The jobs hash of every BullMQ job under the courier and email prefixes
  const dumpJobs = async () => {
    const redis = testRedis();
    const rows = [];
    for (const queue of ["courier", "email", "audit-log"]) {
      let cursor = "0";
      do {
        const [next, keys] = await redis.scan(cursor, "MATCH", `${queuePrefix()}:${queue}:*`, "COUNT", 500);
        cursor = next;
        for (const key of keys) {
          if ((await redis.type(key)) !== "hash") continue;
          const hash = await redis.hgetall(key);
          if (hash.data === undefined || hash.name === undefined) continue;
          rows.push({ queue, name: hash.name, data: hash.data, opts: hash.opts ?? "" });
        }
      } while (cursor !== "0");
    }
    return rows;
  };

  beforeAll(async () => {
    nock.disableNetConnect();
    nock.enableNetConnect(/127\.0\.0\.1|localhost/);
    for (const m of ["log", "info", "warn", "error"]) {
      if (!jest.isMockFunction(console[m])) jest.spyOn(console, m).mockImplementation(() => {});
      consoleSpies.push(console[m]);
    }
    stdout = jest.spyOn(process.stdout, "write").mockImplementation((chunk) => {
      stdoutChunks.push(String(chunk));
      return true;
    });
    jest.spyOn(process.stderr, "write").mockImplementation((chunk) => {
      stdoutChunks.push(String(chunk));
      return true;
    });
    S = await seedCanaryStore(ctx, { slug: "canaryshop" });
  });

  // ---- 1. the flows (first 30 s hook: the staff screens and the store's own calls) ----------
  beforeAll(async () => {
    const ok = (res) => {
      expect(res.status).toBeLessThan(500);
      return res;
    };
    // Steadfast answers, kept for the whole run; the booking and money calls have their own below
    nock(ORIGIN).persist().get(/\/status_by_cid\/.*/).reply(200, statusFixture("in_transit").body);
    nock(ORIGIN).persist().get(/\/trackings_by_invoice\/.*/).reply(...reply("trackings"));
    nock(ORIGIN).persist().get(/\/status_by_invoice\/.*/).reply(...reply("status_by_invoice"));
    // The nightly job queues these syncs and the running worker takes them at once
    nock(ORIGIN).persist().get("/api/v1/get_return_requests").query(true).reply(...reply("return_requests.list"));
    nock(ORIGIN).persist().get(/\/parcel_states\/.*/).query(true).reply(...reply("parcel_states.return_requests"));
    nock(ORIGIN).persist().get("/api/v1/payments").query(true).reply(...reply("payments.list"));
    nock(ORIGIN).persist().get("/api/v1/payments/SFC-88213").reply(...reply("payment.detail"));
    nock(ORIGIN).persist().get("/api/v1/get_balance").reply(...reply("balance"));

    // settings: save, test, S1 read
    ok(await as().patch("/courier/settings/steadfast").send({ apiKey: CANARY.apiKey, secretKey: CANARY.secretKey, defaultNote: "Call first" }));
    ok(await as().post("/courier/settings/steadfast/test"));
    ok(await as().get("/courier/settings/steadfast"));

    // preview and book one
    ok(await as().post("/shipments/preview").send({ orderId: String(S.readyOrder._id) }));
    nock(ORIGIN).post("/api/v1/create_order").reply(...reply("create_order.success"));
    const booked = ok(await as().post("/shipments").send({ orderId: String(S.readyOrder._id) }));

    // bulk: three orders, the real worker books them
    const worker = startCourierWorker();
    try {
      const orders = await inA(() => makeOrders(3, { shippingInfo: { fullName: "Canary A", phone: CANARY.phone, address: CANARY.address } }));
      nock(ORIGIN).post("/api/v1/create_order/bulk-order/extended").reply(200, (uri, body) => bulkReply()(uri, body)[1]);
      const started = ok(await as().post("/shipments/bulk").send({ orderIds: orders.map((o) => String(o._id)) }));
      await eventually(async () => {
        const batch = await inA(() => CourierBatch.findById(started.body.data.batchId).lean());
        if (["queued", "running"].includes(batch.status)) throw new Error("batch not done");
      }, { timeout: 20000, interval: 50 });

      // refresh and check
      ok(await as().post(`/shipments/${S.shipment._id}/refresh`).send({}));
      const checkOrder = await inA(() => Order.create({
        items: [{ name: "T-Shirt", quantity: 1 }], totalAmount: 100, finalAmount: 100, paymentMethod: "cod", orderStatus: "Confirmed",
        invoiceId: "SL-1A2B3C4D", shippingInfo: { fullName: "Canary A", phone: CANARY.phone, address: CANARY.address },
      }));
      const unknown = await inA(() => Shipment.create({
        order: checkOrder._id, provider: "steadfast", invoice: "SL-1A2B3C4D", attempt: 2, status: "unknown_booking", active: true,
        recipient: { name: "Canary A", phone: CANARY.phone, address: CANARY.address }, codAmount: 100, bookedAt: new Date(),
      }));
      ok(await as().post(`/shipments/${unknown._id}/check`).send({}));

      // cancel request, recall, receive
      const bookedId = booked.body.data?.id;
      if (bookedId) ok(await as().post(`/shipments/${bookedId}/cancel-request`).send({ reason: "Customer called" }));
      nock(ORIGIN).post("/api/v1/create_return_request").reply(...reply("return.created"));
      ok(await as().post(`/shipments/${S.shipment._id}/return-request`).send({ reason: "Customer refused" }));
      ok(await as().post(`/shipments/${S.returnShipment._id}/receive`).send({
        lines: [{ productId: String(S.product._id), variantId: null, quantity: 1 }], note: "All good",
      }));

      // webhooks: valid, bad signature, wrong Bearer
      const delivery = (extra = {}) => JSON.stringify({
        notification_type: "delivery_status", consignment_id: 7101, invoice: "INV-A-1", cod_amount: 1060, status: "Delivered",
        delivery_charge: 60, tracking_message: "Delivered", updated_at: "2026-06-01 10:00:00", ...extra,
      });
      await postHook(delivery(), { key: "valid-1" });
      await postHook(delivery({ n: 1 }), { signature: "ab".repeat(32), key: "bad-sig" });
      await postHook(delivery({ n: 2 }), { token: "not-the-token", key: "wrong-bearer" });

      // payouts sync, balance, payouts, COD
      await tenantJob(processCourierJob)({ id: "payouts-job", name: "payouts-sync", data: { tenantId: String(S.tenant._id) } });
      ok(await as().get("/courier-finance/steadfast/balance"));
      ok(await as().get("/courier-finance/steadfast/payouts"));
      ok(await as().get(`/courier-finance/steadfast/payouts/${S.payout.paymentId}`));
      ok(await as().get("/courier-finance/cod-report?format=csv&from=2020-01-01T00:00:00Z&to=2030-01-01T00:00:00Z"));

      // S5 logs, P1, P2
      ok(await as().get("/courier/settings/steadfast/logs"));
      ok(await as().get("/courier/settings/steadfast/logs?type=webhook"));
      const operator = await platformHeaders("support");
      for (const suffix of ["health", "logs", "logs?type=webhook"]) {
        ok(await api(ctx.server).get(`/api/v1/platform/tenants/${S.tenant._id}/courier/${suffix}`).set(operator));
      }

      // jobs: health, nightly, poll scheduler and one sync job in the worker
      // No answer from Steadfast for 3 hours with parcels on the road raises NO_SUCCESS_2H, and so
      // queues the owner's alert mail
      await inA(() => CourierIntegrationState.updateOne({ provider: "steadfast" }, { $set: { lastSuccessAt: new Date(Date.now() - 3 * 3600000) } }, { upsert: true }));
      await runCourierHealth({ now: new Date() });
      await runCourierNightly({ now: new Date() });
      await runPollScheduler({ now: new Date() });
      await enqueueSync(S.shipment, { delayMs: 0 });
      await eventually(async () => {
        const done = await courierQueue.getJobs(["completed", "failed"]);
        if (!done.some((j) => j.name === "sync")) throw new Error("no sync job finished");
      }, { timeout: 20000, interval: 50 });

      // S4 rotation last, so the signed hooks above ran against the canary token. The token in
      // the answer is the one place a token may be shown; from now on it is a secret too.
      const rotated = ok(await as().post("/courier/settings/steadfast/webhook-token"));
      trackRotatedToken(rotated.body.data.token);
    } finally {
      await worker.close();
    }
    nock.cleanAll();
    jobs = await dumpJobs();
    // No audit worker runs in this suite: run the real processor over the queued entries so
    // `auditlogs` holds what the worker would have written, and case 2 scans real documents
    const queued = await auditQueue.getJobs(["waiting", "delayed", "active", "completed", "failed"]);
    for (const job of queued) await tenantJob(processAuditJob)(job);
    output = captured();
  });

  afterAll(async () => {
    nock.cleanAll();
    nock.enableNetConnect();
    stdout?.mockRestore();
    await courierQueue.close();
  });

  it("0. control: the scan finds a canary, a signature and a rotated token when one is there", () => {
    const sig = trackSignature(signWebhook("control-body", "control-token"));
    const probe = `x ${CANARY.apiKey} y ${sig} z ${CANARY.phone}`;
    expect(scanForCanaries(probe)).toEqual(expect.arrayContaining(["apiKey", "signature", "phone"]));
    expect(scanForCanaries(probe, { personal: false })).not.toContain("phone");
    expect(scanForCanaries("017****0111 and nothing else")).toEqual([]);
  });

  it("1. log scan: no key, secret, token or signature in any console output; the phone and address only masked", () => {
    // The capture saw the courier code talk (so an empty scan means clean, not blind)
    expect(output).toMatch(/\[Courier:/);
    expect(scanForCanaries(output)).toEqual([]);
  });

  it("2. stored documents hold no key, secret, token or signature", async () => {
    const names = ["courierapilogs", "courierwebhookevents", "auditlogs", "shipmentevents", "shipments", "courierbatches", "courierpayouts", "courierintegrationstates", "migrations"];
    const empty = [];
    for (const name of names) {
      const docs = await mongoose.connection.db.collection(name).find({}).toArray();
      if (!docs.length) empty.push(name);
      // The phone and address may be stored only on a shipment's recipient and in order documents
      expect({ collection: name, found: scanForCanaries(JSON.stringify(docs), { personal: name !== "shipments" }) }).toEqual({ collection: name, found: [] });
    }
    // The scan is only worth something over documents the run really wrote
    for (const name of ["auditlogs", "courierapilogs", "courierwebhookevents", "shipmentevents", "shipments", "courierbatches", "courierpayouts", "courierintegrationstates"]) {
      expect(empty).not.toContain(name);
    }
  });

  it("3. queued jobs: no secret anywhere; no phone or address in courier or alert jobs", () => {
    const courier = jobs.filter((j) => j.queue === "courier");
    expect(courier.length).toBeGreaterThan(0);
    expect(jobs.some((j) => j.queue === "audit-log")).toBe(true);
    expect(courier.map((j) => j.name)).toEqual(expect.arrayContaining(["bulk-chunk", "sync"]));
    for (const job of jobs) {
      const text = `${job.data}\n${job.opts}`;
      const personal = job.queue === "courier" || job.name === "send-courier-alert";
      expect({ queue: job.queue, name: job.name, found: scanForCanaries(text, { personal }) }).toEqual({ queue: job.queue, name: job.name, found: [] });
    }
    expect(jobs.some((j) => j.queue === "email" && j.name === "send-courier-alert")).toBe(true);
  });

  describe("4. every courier route answers without a secret", () => {
    const routes = routeInventory().filter((r) => ROUTE_SCOPE.test(r.fullPath));
    const key = (r) => `${r.method} ${r.fullPath}`;
    const specs = () => routeSpecs(S);
    const calledRoutes = routes.filter((r) => !SKIP[key(r)]);
    let platform;

    beforeAll(async () => {
      platform = await platformHeaders("superadmin");
    });
    beforeEach(() => {
      nock.disableNetConnect();
      nock.enableNetConnect(/127\.0\.0\.1|localhost/);
      require("../../src/middleware/rateLimit.middleware").resetRateLimitCounters();
    });
    // What a call needs so that it reaches Steadfast and answers, instead of stopping at a refusal
    const PREP = {
      "GET /api/v1/courier-finance/steadfast/balance": async () => {
        nock(ORIGIN).get("/api/v1/get_balance").reply(...reply("balance"));
      },
      "POST /api/v1/courier/settings/:courier/test": async () => {
        nock(ORIGIN).get("/api/v1/get_balance").reply(...reply("balance"));
      },
      "POST /api/v1/shipments/:id/refresh": async () => {
        await inA(() => Shipment.updateOne({ _id: S.shipment._id }, { $set: { "sync.lastPolledAt": null } }));
        nock(ORIGIN).get(/\/status_by_cid\/.*/).reply(200, statusFixture("in_transit").body);
        nock(ORIGIN).get(/\/trackings_by_invoice\/.*/).reply(...reply("trackings"));
      },
    };
    afterEach(() => nock.cleanAll());

    it("covers the whole courier surface: each route is called or skipped with a reason", () => {
      const known = specs();
      const missing = routes.filter((r) => !known[key(r)] && !SKIP[key(r)]).map((r) => `new courier route not covered: ${r.method} ${r.fullPath}`);
      expect(missing).toEqual([]);
      for (const [route, reason] of Object.entries(SKIP)) expect({ route, reason: typeof reason === "string" && reason.length > 10 }).toEqual({ route, reason: true });
      expect(calledRoutes.length).toBeGreaterThan(40);
    });

    it.each(calledRoutes.map((r) => [key(r), r]))("%s", async (name, route) => {
      const spec = specs()[name];
      if (!spec) return; // reported by the coverage case above
      await PREP[name]?.();
      // The webhook is signed with the store's current token (S4 has rotated it since the seed)
      const webhookToken = spec.webhook ? (await settings.getSettings(S.tenant._id)).steadfast.webhookToken : undefined;
      const res = await execute(ctx.server, route, S, spec, spec.platform ? { headers: platform } : { token: S.token, webhookToken });
      const rotation = /webhook-token$/.test(route.fullPath) && route.method === "POST";
      let text = JSON.stringify(res.body ?? {}) + JSON.stringify(res.headers ?? {}) + (res.text ?? "");
      if (rotation) {
        // S4: only the `token` field may carry the new token, and it is not a stored canary
        expect(res.status).toBe(200);
        const fresh = res.body.data.token;
        expect(typeof fresh).toBe("string");
        expect(Object.values(CANARY)).not.toContain(fresh);
        expect((await settings.getSettings(S.tenant._id)).steadfast.webhookToken).toBe(fresh);
        trackRotatedToken(fresh);
        text = text.split(fresh).join("<new-token>");
      }
      const personal = !RECIPIENT_ANSWERS.test(route.fullPath);
      expect({ route: name, status: res.status, found: scanForCanaries(text, { personal }) }).toEqual({ route: name, status: res.status, found: [] });
    });
  });

  it("5. settings never return secret values: isSet and last4 only", async () => {
    const seller = (await as().get("/courier/settings/steadfast").expect(200)).body.data;
    expect(seller.values.apiKey).toEqual({ isSet: true, last4: CANARY.apiKey.slice(-4), updatedAt: expect.anything() });
    expect(seller.values.secretKey).toMatchObject({ isSet: true, last4: CANARY.secretKey.slice(-4) });
    const operator = await platformHeaders("superadmin");
    const platform = (await api(ctx.server).get(`/api/v1/platform/tenants/${S.tenant._id}/settings`).set(operator).expect(200)).body;
    const steadfast = platform.data?.settings?.steadfast ?? platform.data?.steadfast ?? platform.data;
    expect(JSON.stringify(steadfast)).toMatch(/"isSet":true/);
    for (const body of [seller, platform]) {
      const text = JSON.stringify(body);
      expect(scanForCanaries(text, { personal: false })).toEqual([]);
      expect(text).not.toMatch(/keyHash|webhookTokenRotatedAt/);
    }
    const hooks = (await api(ctx.server).get(`/api/v1/platform/tenants/${S.tenant._id}/settings/webhooks`).set(operator).expect(200)).body;
    expect(JSON.stringify(hooks)).not.toMatch(/keyHash|webhookTokenRotatedAt/);
    expect(scanForCanaries(JSON.stringify(hooks), { personal: false })).toEqual([]);
  });

  it("6. masking: a non-owner gets body null; the owner gets personal keys redacted; strings are redacted", async () => {
    const viewer = await createUserIn(S.tenant, { grants: { "courier-merchant": ["view"] } });
    await inA(() => CourierWebhookEvent.create({
      provider: "steadfast", dedupeKey: "mask-1", authOk: true, signatureOk: true, result: "applied", headers: {},
      body: { notification_type: "consignment_update", recipient_phone: CANARY.phone, recipient_name: "Canary A", recipient_address: CANARY.address, phone: CANARY.phone, consignment_id: 7101 },
      parsed: { notificationType: "consignment_update", consignmentId: "7101" }, shipment: S.shipment._id,
    }));
    const url = "/courier/settings/steadfast/logs?type=webhook";
    const asViewer = await api(ctx.server, { token: tokenFor(viewer), tenant: S.slug }).get(url).expect(200);
    expect(asViewer.body.data.items.length).toBeGreaterThan(0);
    for (const item of asViewer.body.data.items) expect(item.body).toBeNull();

    const asOwner = await as().get(url).expect(200);
    const row = asOwner.body.data.items.find((i) => i.body?.notification_type === "consignment_update" && "recipient_phone" in i.body);
    expect(row.body).toMatchObject({ recipient_phone: "<redacted>", recipient_name: "<redacted>", recipient_address: "<redacted>", phone: "<redacted>" });
    expect(scanForCanaries(JSON.stringify(asOwner.body))).toEqual([]);

    expect(maskBody(`{"phone":"${CANARY.phone}"}`)).toBe("<redacted>");
    expect(maskBody(CANARY.phone)).toBe("<redacted>");
    // Nested strings are not redacted: only a top-level string is (courierLogs.branches.test.js pins this)
    expect(maskBody({ note: "ok" })).toEqual({ note: "ok" });
  });

  it("7. retention: API logs and webhook events expire after 30 days (NFR-10)", async () => {
    const find = async (Model, field) => (await Model.collection.indexes()).find((i) => i.key[field] === 1 && Object.keys(i.key).length === 1);
    expect((await find(CourierApiLog, "createdAt")).expireAfterSeconds).toBe(2592000);
    expect((await find(CourierWebhookEvent, "receivedAt")).expireAfterSeconds).toBe(2592000);
    expect(2592000).toBe(30 * 24 * 3600);
  });

  it("8. a bulk body over 8 KB is stored and shown with no recipient name, phone or address (I3)", async () => {
    nock.disableNetConnect();
    nock.enableNetConnect(/127\.0\.0\.1|localhost/);
    const worker = startCourierWorker();
    try {
      const bulkShipping = { fullName: "Canary Bulk Name", phone: CANARY.phone, address: CANARY.address };
      const orders = await inA(() => Order.create(Array.from({ length: 40 }, (_, i) => ({
        items: [{ name: "T-Shirt", quantity: 2, size: "L" }], totalAmount: 1000, finalAmount: 1060, paymentMethod: "cod",
        orderStatus: "Confirmed", invoiceId: `SL-BIG-${i + 1}`, shippingInfo: bulkShipping,
      })), { ordered: true }));
      nock(ORIGIN).post("/api/v1/create_order/bulk-order/extended").reply(200, (uri, body) => bulkReply()(uri, body)[1]);
      const started = await as().post("/shipments/bulk").send({ orderIds: orders.map((o) => String(o._id)) }).expect(202);
      await eventually(async () => {
        const batch = await inA(() => CourierBatch.findById(started.body.data.batchId).lean());
        if (["queued", "running"].includes(batch.status)) throw new Error("batch not done");
      }, { timeout: 20000, interval: 50 });
    } finally {
      await worker.close();
      nock.cleanAll();
    }
    const rows = await inA(() => CourierApiLog.find({ operation: /bulk/i }).lean());
    const big = rows.filter((r) => r.request?.truncated === true);
    expect(big.length).toBeGreaterThan(0);
    const personal = ["Canary Bulk Name", CANARY.phone, CANARY.address];
    for (const r of rows) for (const v of personal) expect(JSON.stringify(r)).not.toContain(v);
    const shown = await as().get("/courier/settings/steadfast/logs?limit=100").expect(200);
    for (const v of personal) expect(JSON.stringify(shown.body)).not.toContain(v);
    expect(JSON.stringify(shown.body)).toContain("truncated");
  });
});
