// Sprint 6 Task 17, cases 10-15: one store never reads, changes or learns about another store's
// courier data, through a route, a webhook, a queued job or a Redis key. Tenants A and B are each
// built by seedCanaryStore with different canaries.
const mongoose = require("mongoose");
const nock = require("nock");
const request = require("supertest");
const { useIntegrationApp } = require("../setup/integration");
const { api } = require("../helpers/api");
const { setPlatformEnv, createPlatformUser } = require("../helpers/platform");
const { signWebhook } = require("../helpers/webhook");
const { testRedis } = require("../helpers/redis");
const { routeInventory } = require("../helpers/routeInventory");
const { signPlatformAccessToken } = require("../../src/utils/platformTokens");
const { runForTenant } = require("../../src/tenancy/context");
const { tenantJob } = require("../../src/tenancy/queue");
const Shipment = require("../../src/models/shipment.model");
const ShipmentEvent = require("../../src/models/shipmentEvent.model");
const CourierBatch = require("../../src/models/courierBatch.model");
const CourierPayout = require("../../src/models/courierPayout.model");
const CourierWebhookEvent = require("../../src/models/courierWebhookEvent.model");
const CourierApiLog = require("../../src/models/courierApiLog.model");
const Order = require("../../src/models/order.model");
const { processWebhookEvent } = require("../../src/service/couriers/courierWebhook.service");
const { courierQueue } = require("../../src/queues/courier.queue");
const { processCourierJob } = require("../../src/workers/courier.worker");
const { seedCanaryStore, scanForCanaries, trackSignature, routeSpecs, execute, CANARY_B } = require("./canaries");

const ROUTE_SCOPE = /^\/api\/v1\/(courier|shipments|courier-finance|hooks\/steadfast|platform\/tenants\/:tenantId\/(courier|settings))/;
// The :id routes: a shipment, a batch or a payout named in the path
const ID_ROUTES = [
  "GET /api/v1/shipments/:id",
  "GET /api/v1/shipments/:id/events",
  "POST /api/v1/shipments/:id/refresh",
  "POST /api/v1/shipments/:id/check",
  "POST /api/v1/shipments/:id/retry",
  "POST /api/v1/shipments/:id/cancel-request",
  "POST /api/v1/shipments/:id/return-request",
  "POST /api/v1/shipments/:id/receive",
  "GET /api/v1/shipments/batches/:batchId",
  "POST /api/v1/shipments/batches/:batchId/retry-failed",
  "GET /api/v1/courier-finance/steadfast/payouts/:paymentId",
];

describe("courier tenant isolation matrix", () => {
  const ctx = useIntegrationApp({
    clearAfterEach: false,
    awaitIndexes: ["Shipment", "ShipmentEvent", "CourierIntegrationState", "CourierWebhookEvent", "CourierBatch", "CourierPayout", "CourierApiLog", "CourierReturn"],
  });
  let A;
  let B;
  let operator;
  const inA = (fn) => runForTenant(A.tenant._id, fn);
  const inB = (fn) => runForTenant(B.tenant._id, fn);
  const routes = routeInventory().filter((r) => ROUTE_SCOPE.test(r.fullPath));
  const route = (name) => routes.find((r) => `${r.method} ${r.fullPath}` === name);
  const asA = () => api(ctx.server, { token: A.token, tenant: A.slug });
  // A's token and store header, B's ids
  const bAsSeenByA = () => ({ ...B, slug: A.slug });

  // Everything B owns that a request from A could name or reveal
  const bMarkers = () => [
    ...[B.shipment, B.returnShipment, B.batch, B.payout, B.webhookEvent, B.apiLog, B.shipmentOrder, B.returnOrder, B.readyOrder, B.tenant].map((d) => String(d._id)),
    B.shipment.invoice, B.returnShipment.invoice, B.shipment.consignmentId, B.returnShipment.consignmentId, B.shipment.trackingCode,
    B.payout.paymentId, "SL-B-S1", "SL-B-R1", "SL-B-READY", B.webhookKey,
  ];
  const leaks = (text) => [
    ...bMarkers().filter((m) => text.includes(m)).map(() => "B id or invoice"),
    ...scanForCanaries(text).filter((n) => n.startsWith("B.")),
  ];

  const snapshotB = async () => inB(async () => JSON.stringify({
    shipments: await Shipment.find({}).sort({ _id: 1 }).lean(),
    events: await ShipmentEvent.find({}).sort({ _id: 1 }).lean(),
    batches: await CourierBatch.find({}).sort({ _id: 1 }).lean(),
    payouts: await CourierPayout.find({}).sort({ _id: 1 }).lean(),
    hooks: await CourierWebhookEvent.find({}).sort({ _id: 1 }).lean(),
    logs: await CourierApiLog.find({}).sort({ _id: 1 }).lean(),
    orders: await Order.find({}).sort({ _id: 1 }).lean(),
  }));

  const idRequests = () => ID_ROUTES.map((name) => [name, execute(ctx.server, route(name), bAsSeenByA(), routeSpecs(B)[name], { token: A.token, tenant: A.slug })]);
  const signedHook = (S, raw, key) => {
    const signature = trackSignature(signWebhook(raw, S.canary.webhookToken));
    return request(ctx.server).post(`/api/v1/hooks/steadfast/${S.webhookKey}`).set({
      authorization: `Bearer ${S.canary.webhookToken}`, "x-signature": signature, "idempotency-key": key, "content-type": "application/json",
    }).send(raw);
  };
  const namingB = JSON.stringify({
    notification_type: "delivery_status", consignment_id: 8101, invoice: "INV-B-1", cod_amount: 1060, status: "Delivered", delivery_charge: 60, tracking_message: "Delivered", updated_at: "2026-06-01 10:00:00",
  });
  const platformGet = (tenant, suffix) => api(ctx.server).get(`/api/v1/platform/tenants/${tenant._id}/courier/${suffix}`).set(operator);

  beforeAll(async () => {
    nock.disableNetConnect();
    nock.enableNetConnect(/127\.0\.0\.1|localhost/);
    A = await seedCanaryStore(ctx, { slug: "isoshopa", tag: "A" });
    B = await seedCanaryStore(ctx, { slug: "isoshopb", tag: "B", canary: CANARY_B });
    setPlatformEnv();
    operator = { Authorization: `Bearer ${signPlatformAccessToken(await createPlatformUser({ role: "support" }))}` };
  });
  const cleanups = [];
  const afterThis = (fn) => cleanups.push(fn);
  afterEach(async () => {
    for (const fn of cleanups.splice(0)) await fn();
  });
  beforeEach(() => {
    nock.disableNetConnect();
    nock.enableNetConnect(/127\.0\.0\.1|localhost/);
    require("../../src/middleware/rateLimit.middleware").resetRateLimitCounters();
  });
  afterEach(() => nock.cleanAll());
  afterAll(async () => {
    nock.enableNetConnect();
    await courierQueue.close();
  });

  it("control: the two stores' markers differ, and a leak would be seen", async () => {
    expect(String(A.shipment._id)).not.toBe(String(B.shipment._id));
    expect(leaks(`x ${B.shipment.invoice} y`)).not.toEqual([]);
    expect(leaks(`x ${B.canary.apiKey}`)).toEqual(["B.apiKey"]);
    expect(leaks(JSON.stringify((await asA().get("/shipments").expect(200)).body))).toEqual([]);
  });

  it("10. every :id route with A's token and B's ids is a 404, and B's documents do not change", async () => {
    const before = await snapshotB();
    for (const [name, pending] of idRequests()) {
      const res = await pending;
      expect({ route: name, status: res.status }).toEqual({ route: name, status: 404 });
      expect({ route: name, leaks: leaks(JSON.stringify(res.body) + (res.text ?? "")) }).toEqual({ route: name, leaks: [] });
    }
    // by-order answers a list, so a B order gives A nothing
    const byOrder = await asA().get(`/shipments/by-order/${B.shipmentOrder._id}`);
    expect([200, 404]).toContain(byOrder.status);
    if (byOrder.status === 200) expect(byOrder.body.data.items).toEqual([]);
    expect(await snapshotB()).toBe(before);
  });

  it("11. every list route with A's token holds none of B's ids, invoices or canaries", async () => {
    const lists = [
      "/shipments", "/shipments?status=in_transit", "/shipments/ready", "/shipments/attention", "/shipments/counts", "/shipments/overview?from=2026-01-01T00:00:00Z&to=2026-12-31T00:00:00Z", "/shipments/health",
      ...["recalls", "coming-back", "to-receive", "received"].map((tab) => `/shipments/returns?tab=${tab}`),
      "/courier-finance/steadfast/payouts", "/courier-finance/cod-report", "/courier-finance/cod-report?format=csv&from=2020-01-01T00:00:00Z&to=2030-01-01T00:00:00Z",
      "/courier/settings/steadfast/logs", "/courier/settings/steadfast/logs?type=webhook", "/courier/settings/steadfast",
    ];
    const seen = {};
    for (const url of lists) {
      const res = await asA().get(url).buffer(true);
      expect({ url, status: res.status }).toEqual({ url, status: 200 });
      const text = JSON.stringify(res.body ?? {}) + (res.text ?? "");
      expect({ url, leaks: leaks(text) }).toEqual({ url, leaks: [] });
      seen[url] = text;
    }
    // The lists are not empty: A's own rows are there, so "no B" means something
    expect(seen["/shipments"]).toContain(String(A.shipment._id));
    expect(seen["/shipments/ready"]).toContain(String(A.readyOrder._id));
    expect(seen["/shipments/returns?tab=to-receive"]).toContain(String(A.returnShipment._id));
    expect(seen["/courier-finance/steadfast/payouts"]).toContain(A.payout.paymentId);
    expect(seen["/courier/settings/steadfast/logs"]).toContain(String(A.apiLog._id));
    expect(seen["/courier/settings/steadfast/logs?type=webhook"]).toContain(String(A.webhookEvent._id));
    expect(seen["/courier-finance/cod-report"]).toContain(A.shipment.invoice);
  });

  it("12. a signed webhook to A's key that names B's consignment is stored for A and touches nothing of B", async () => {
    const before = await snapshotB();
    const res = await signedHook(A, namingB, "iso-12").expect(200);
    expect(res.body).toEqual({ status: "success" });
    const rows = await inA(() => CourierWebhookEvent.find({ "parsed.consignmentId": "8101" }).lean());
    expect(rows).toHaveLength(1);
    // A's own log now names B's consignment (it is A's record of what A received); the other
    // cases scan A's logs for B's data, so this row goes again when the case is done
    afterThis(() => inA(() => CourierWebhookEvent.deleteOne({ _id: rows[0]._id })));
    expect(rows[0]).toMatchObject({ authOk: true, signatureOk: true });
    expect(String(rows[0].tenantId)).toBe(String(A.tenant._id));
    // Processing it finds no shipment in A and so changes nothing anywhere
    await inA(() => processWebhookEvent(rows[0]._id));
    expect(await inA(() => ShipmentEvent.countDocuments({ source: "webhook", shipment: B.shipment._id }))).toBe(0);
    expect(await snapshotB()).toBe(before);
    // B's own token does not open A's URL either
    await signedHook({ ...A, canary: B.canary }, namingB, "iso-12b").expect(401);
  });

  it("13. a sync job stamped with A and B's shipment id, and a webhook job with B's event id, find nothing", async () => {
    const before = await snapshotB();
    const run = (name, data) => tenantJob(processCourierJob)({ id: `iso-${name}`, name, data: { tenantId: String(A.tenant._id), ...data } });
    const sync = await run("sync", { shipmentId: String(B.shipment._id), reason: "poll" });
    expect(sync.result).toBe("skipped");
    const hook = await run("webhook", { eventId: String(B.webhookEvent._id) });
    expect(hook.result).toBe("ignored");
    await expect(run("tracking", { shipmentId: String(B.shipment._id) })).resolves.toMatchObject({ eventsAdded: 0 });
    expect(await snapshotB()).toBe(before);
    // A job for an id that exists nowhere behaves the same, so "not found" is not a B-specific answer
    expect((await run("sync", { shipmentId: String(new mongoose.Types.ObjectId()) })).result).toBe("skipped");
  });

  it("14. P1 and P2 for A show A's health and logs only", async () => {
    for (const suffix of ["health", "logs", "logs?type=webhook"]) {
      const res = await platformGet(A.tenant, suffix).expect(200);
      expect({ suffix, leaks: leaks(JSON.stringify(res.body)) }).toEqual({ suffix, leaks: [] });
    }
    const logs = await platformGet(A.tenant, "logs").expect(200);
    expect(JSON.stringify(logs.body)).toContain(String(A.apiLog._id));
    const theirs = await platformGet(B.tenant, "logs").expect(200);
    expect(JSON.stringify(theirs.body)).not.toContain(String(A.apiLog._id));
  });

  it("15. Redis keys written by A's requests never carry B's tenant id, webhook key or shipment ids", async () => {
    const redis = testRedis();
    await redis.flushdb();
    for (const [, pending] of idRequests()) await pending;
    await asA().get("/shipments").expect(200);
    await asA().get("/courier-finance/steadfast/balance");
    await signedHook(A, namingB, "iso-15").expect(200);
    await tenantJob(processCourierJob)({ id: "iso-15-sync", name: "sync", data: { tenantId: String(A.tenant._id), shipmentId: String(B.shipment._id), reason: "poll" } });
    await platformGet(A.tenant, "health").expect(200);
    await platformGet(A.tenant, "logs").expect(200);

    const keys = await redis.keys("*");
    expect(keys.length).toBeGreaterThan(0);
    const named = (needle) => keys.filter((k) => k.includes(needle));
    expect(named(String(B.tenant._id))).toEqual([]);
    expect(named(B.webhookKey)).toEqual([]);
    expect(named(String(B.shipment._id))).toEqual([]);
    expect(named(String(B.batch._id))).toEqual([]);
    expect(named(B.payout.paymentId)).toEqual([]);
    // Non-vacuous: keys that carry a tenant id carry A's
    expect(named(String(A.tenant._id)).length + named(A.webhookKey).length).toBeGreaterThan(0);
  });
});
