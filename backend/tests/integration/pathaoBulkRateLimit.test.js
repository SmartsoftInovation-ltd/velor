// Review H1: a Pathao bulk at the DEFAULT rate limit (60 a minute, a bucket of 1) books every
// order. The real limiter runs on Redis with its default rpm and its default waits; only its clock
// runs 50x faster (1 token every 20 ms of real time), so 120 orders finish in seconds. Chunks of
// one batch run one after another, and an order the local limiter held back is never failed:
// it waits for its turn and is sent exactly once.
const nock = require("nock");
const { useIntegrationApp } = require("../setup/integration");
const { api } = require("../helpers/api");
const { tenantFactory } = require("../factories");
const { createUserIn, tokenFor } = require("../helpers/auth");
const { testRedis } = require("../helpers/redis");
const { eventually } = require("../helpers/wait");
const { makeOrders } = require("../helpers/bulk");
const { runForTenant } = require("../../src/tenancy/context");
const settings = require("../../src/settings/settings.service");
const Shipment = require("../../src/models/shipment.model");
const ShipmentEvent = require("../../src/models/shipmentEvent.model");
const CourierBatch = require("../../src/models/courierBatch.model");
const CourierIntegrationState = require("../../src/models/courierIntegrationState.model");
const { courierQueue } = require("../../src/queues/courier.queue");
const { startCourierWorker } = require("../../src/workers/courier.worker");
const { createRateLimiter } = require("../../src/service/couriers/courierRateLimiter");
const { pathaoProvider } = require("../../src/service/couriers/providers/pathao/pathaoProvider");
const { TEST_CREDS, loadFixture } = require("../fixtures/pathao");
const { TEST_BASE_URL, TEST_KEYS } = require("../fixtures/steadfast");
const { useLogScan } = require("../helpers/pathaoLogScan");

useLogScan();

const HOST = "https://pathao.ratelimit.example";
const ORDERS = "/aladdin/api/v1/orders";
const FIXTURE = loadFixture("create-order");
const TOTAL = 120;
const SPEED = 50;

describe("a Pathao bulk at the default rate limit books every order (review H1)", () => {
  const app = useIntegrationApp();
  let tenant;
  let owner;
  let worker;
  let creates;
  const inT = (fn) => runForTenant(tenant._id, fn);

  beforeAll(() => {
    nock.disableNetConnect();
    nock.enableNetConnect(/127\.0\.0\.1|localhost/);
  });
  afterAll(async () => {
    nock.cleanAll();
    nock.enableNetConnect();
    await courierQueue.close();
  });

  beforeEach(async () => {
    await testRedis().flushdb();
    process.env.PATHAO_SANDBOX_BASE_URL = HOST;
    process.env.PATHAO_LIVE_BASE_URL = HOST;
    // The default limit on purpose: no COURIER_PATHAO_RPM_PER_KEY
    delete process.env.COURIER_PATHAO_RPM_PER_KEY;
    tenant = await tenantFactory.create({ slug: "pathaorl" });
    owner = await createUserIn(tenant, { owner: true });
    await settings.updateSection(tenant._id, "steadfast", {
      enabled: true, baseUrl: TEST_BASE_URL, apiKey: TEST_KEYS.apiKey, secretKey: TEST_KEYS.secretKey, courierV2: true,
    });
    await settings.updateSection(tenant._id, "pathao", { enabled: true, environment: "sandbox", storeId: "130820", ...TEST_CREDS });
    settings.clearSettingsCache();
    await Promise.all([Shipment.init(), ShipmentEvent.init(), CourierIntegrationState.init(), CourierBatch.init()]);

    // The real limiter, default rpm and waits, on a clock 50x faster than the wall clock
    const t0 = Date.now();
    pathaoProvider.injected.rateLimiter = createRateLimiter({
      provider: "pathao",
      redis: testRedis(),
      now: () => t0 + (Date.now() - t0) * SPEED,
      sleep: (ms) => new Promise((r) => setTimeout(r, Math.ceil(ms / SPEED))),
    });
    expect(pathaoProvider.injected.rateLimiter.rpm).toBe(60);

    creates = [];
    nock(HOST).persist().post(/issue-token/).reply(200, loadFixture("token").body);
    nock(HOST).persist().post(ORDERS).reply((uri, raw) => {
      const body = typeof raw === "string" ? JSON.parse(raw) : raw;
      creates.push({ invoice: body.merchant_order_id, at: Date.now() });
      return [200, {
        ...FIXTURE.body,
        data: { ...FIXTURE.body.data, consignment_id: `RL-${body.merchant_order_id}`, merchant_order_id: body.merchant_order_id },
      }];
    });
  });
  afterEach(async () => {
    if (worker) await worker.close();
    worker = null;
    pathaoProvider.injected.rateLimiter = undefined;
    nock.cleanAll();
    jest.restoreAllMocks();
  });

  it("120 orders: all booked, none failed RATE_LIMITED_LOCAL, each sent once, chunks one after another", async () => {
    const orders = await inT(() => makeOrders(TOTAL));
    const res = await api(app.server, { token: tokenFor(owner), tenant: "pathaorl" })
      .post("/shipments/bulk")
      .send({ provider: "pathao", orderIds: orders.map((o) => String(o._id)), options: { weightKg: 1 } });
    expect(res.status).toBe(202);
    const { batchId } = res.body.data;

    worker = startCourierWorker();
    const batch = await eventually(async () => {
      const b = await inT(() => CourierBatch.findById(batchId).lean());
      if (["queued", "running"].includes(b.status)) throw new Error(`batch is ${b.status} ${JSON.stringify(b.counts)}`);
      return b;
    }, { timeout: 90000, interval: 100 });

    expect(batch.items.filter((i) => i.code === "RATE_LIMITED_LOCAL")).toEqual([]);
    expect(batch.status).toBe("completed");
    expect(batch.counts).toEqual({ booked: TOTAL, failed: 0, checking: 0, skipped: 0, pending: 0 });
    expect(batch.chunks).toBe(3);

    // Every order sent exactly once
    expect(creates).toHaveLength(TOTAL);
    expect(new Set(creates.map((c) => c.invoice)).size).toBe(TOTAL);
    const all = await inT(() => Shipment.find({}).lean());
    expect(all).toHaveLength(TOTAL);
    expect(all.every((s) => s.consignmentId === `RL-${s.invoice}`)).toBe(true);

    // Chunk k's last create_order went out before chunk k+1's first
    const chunkOf = new Map(batch.items.map((i) => [String(i.invoice), i.chunk]));
    const span = [0, 1, 2].map((k) => {
      const times = creates.filter((c) => chunkOf.get(c.invoice) === k).map((c) => c.at);
      return { first: Math.min(...times), last: Math.max(...times), n: times.length };
    });
    expect(span.map((s) => s.n)).toEqual([50, 50, 20]);
    expect(span[0].last).toBeLessThanOrEqual(span[1].first);
    expect(span[1].last).toBeLessThanOrEqual(span[2].first);
  }, 120000);
});
