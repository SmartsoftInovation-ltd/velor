// Sprint 3 Task 17 (PFR-SH7): a Pathao bulk of 200 orders, run by the real courier worker, ends
// with the right counts. Replies are chosen by the order's index: every 20th is refused (422),
// every 25th (offset 1) times out, the rest book with consignment DL<i>. Every create_order is
// counted; every Pathao host is mocked with nock.
const nock = require("nock");
const { useIntegrationApp } = require("../setup/integration");
const { api } = require("../helpers/api");
const { tenantFactory } = require("../factories");
const { createUserIn, tokenFor } = require("../helpers/auth");
const { testRedis } = require("../helpers/redis");
const { eventually } = require("../helpers/wait");
const { makeOrders, invoiceOf } = require("../helpers/bulk");
const { runForTenant } = require("../../src/tenancy/context");
const settings = require("../../src/settings/settings.service");
const Shipment = require("../../src/models/shipment.model");
const ShipmentEvent = require("../../src/models/shipmentEvent.model");
const CourierBatch = require("../../src/models/courierBatch.model");
const CourierIntegrationState = require("../../src/models/courierIntegrationState.model");
const courierEvents = require("../../src/service/couriers/courierEvents");
const { courierQueue } = require("../../src/queues/courier.queue");
const { startCourierWorker } = require("../../src/workers/courier.worker");
const { TEST_CREDS, loadFixture } = require("../fixtures/pathao");
const { TEST_BASE_URL, TEST_KEYS } = require("../fixtures/steadfast");
const { useLogScan } = require("../helpers/pathaoLogScan");

useLogScan();

const HOST = "https://pathao.bulk200.example";
const ORDERS = "/aladdin/api/v1/orders";
const FIXTURE = loadFixture("create-order");
const TOTAL = 200;
// Far above the write timeout, which is itself far above a mocked reply under CI load (coverage,
// two workers): a normal reply that took over 150 ms was counted as checking and made this flaky
const SLOW_MS = 3000;
const REFUSED = {
  message: "Please fix the given errors", type: "error", code: 422,
  errors: { recipient_address: ["The recipient address is too short."] },
};

// SL-B0001 → 0 (helpers/bulk invoiceOf is 0-based, the invoice 1-based)
const indexOf = (invoice) => Number(invoice.slice("SL-B".length)) - 1;
const refused = (i) => i % 20 === 0;
const slow = (i) => i % 25 === 1;

describe("a Pathao bulk of 200 ends with the right counts (Task 17)", () => {
  const app = useIntegrationApp();
  let tenant;
  let owner;
  let worker;
  let creates;
  let progress;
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
    // 200 parcels: lift the 1-call-a-second limiter (useIntegrationApp restores env per test)
    process.env.COURIER_PATHAO_RPM_PER_KEY = "100000";
    process.env.COURIER_HTTP_WRITE_TIMEOUT_MS = "800";
    tenant = await tenantFactory.create({ slug: "pathaobulk200" });
    owner = await createUserIn(tenant, { owner: true });
    await settings.updateSection(tenant._id, "steadfast", {
      enabled: true, baseUrl: TEST_BASE_URL, apiKey: TEST_KEYS.apiKey, secretKey: TEST_KEYS.secretKey, courierV2: true,
    });
    await settings.updateSection(tenant._id, "pathao", { enabled: true, environment: "sandbox", storeId: "130820", ...TEST_CREDS });
    settings.clearSettingsCache();
    await Promise.all([Shipment.init(), ShipmentEvent.init(), CourierIntegrationState.init(), CourierBatch.init()]);
    progress = jest.spyOn(courierEvents, "publishBatchProgress");

    creates = [];
    nock(HOST).persist().post(/issue-token/).reply(200, loadFixture("token").body);
    nock(HOST).persist().post(ORDERS).reply(function reply(uri, raw, cb) {
      const body = typeof raw === "string" ? JSON.parse(raw) : raw;
      creates.push(body);
      const i = indexOf(body.merchant_order_id);
      const booked = [200, {
        ...FIXTURE.body,
        data: { ...FIXTURE.body.data, consignment_id: `DL${i}`, merchant_order_id: body.merchant_order_id },
      }];
      if (slow(i)) setTimeout(() => cb(null, booked), SLOW_MS);
      else if (refused(i)) cb(null, [422, REFUSED]);
      else cb(null, booked);
    });
  });
  afterEach(async () => {
    if (worker) await worker.close();
    worker = null;
    nock.cleanAll();
    jest.restoreAllMocks();
  });

  it("200 orders: 182 booked, 10 failed, 8 checking; 200 create_order requests, each invoice once", async () => {
    const orders = await inT(() => makeOrders(TOTAL));
    const res = await api(app.server, { token: tokenFor(owner), tenant: "pathaobulk200" })
      .post("/shipments/bulk")
      .send({ provider: "pathao", orderIds: orders.map((o) => String(o._id)), options: { weightKg: 1 } });
    expect(res.status).toBe(202);
    expect(res.body.data).toMatchObject({ total: TOTAL, accepted: TOTAL, skipped: [] });
    const { batchId } = res.body.data;

    worker = startCourierWorker();
    const batch = await eventually(async () => {
      const b = await inT(() => CourierBatch.findById(batchId).lean());
      if (["queued", "running"].includes(b.status)) throw new Error(`batch is ${b.status}`);
      return b;
    }, { timeout: 60000, interval: 100 });

    expect(batch.status).toBe("completed_with_errors");
    expect(batch.total).toBe(TOTAL);
    expect(batch.counts).toEqual({ booked: 182, failed: 10, checking: 8, skipped: 0, pending: 0 });

    // Exactly 200 create_order requests, each merchant order id once, each with the bulk weight
    expect(creates).toHaveLength(TOTAL);
    const invoices = creates.map((b) => b.merchant_order_id);
    expect(new Set(invoices).size).toBe(TOTAL);
    expect([...invoices].sort()).toEqual(orders.map((_, i) => invoiceOf(i)).sort());
    expect(creates.every((b) => b.item_weight === 1)).toBe(true);

    const all = await inT(() => Shipment.find({}).lean());
    expect(all).toHaveLength(TOTAL);
    const booked = all.filter((s) => s.consignmentId);
    expect(booked).toHaveLength(182);
    expect(new Set(booked.map((s) => s.consignmentId)).size).toBe(182);
    booked.forEach((s) => expect(s.consignmentId).toBe(`DL${indexOf(s.invoice)}`));
    expect(booked.every((s) => !["booking", "unknown_booking", "failed"].includes(s.status))).toBe(true);

    const unknown = all.filter((s) => s.status === "unknown_booking");
    expect(unknown).toHaveLength(8);
    expect(unknown.every((s) => slow(indexOf(s.invoice)))).toBe(true);
    unknown.forEach((s) => expect(s.awaitingWebhookUntil).toBeInstanceOf(Date));

    const failed = all.filter((s) => s.status === "failed");
    expect(failed).toHaveLength(10);
    expect(failed.every((s) => refused(indexOf(s.invoice)))).toBe(true);

    // The failed items carry the refusal; the checking ones point at their uncertain shipment
    expect(batch.items.filter((i) => i.status === "failed").every((i) => i.code === "COURIER_VALIDATION_FAILED")).toBe(true);
    expect(batch.items.filter((i) => i.status === "checking").map((i) => String(i.shipment)).sort())
      .toEqual(unknown.map((s) => String(s._id)).sort());

    // The last batch-progress event (socket event courier:batch-progress) carries the final counts
    expect(courierEvents.EVENTS.BATCH_PROGRESS).toBe("courier:batch-progress");
    await eventually(() => {
      const payloads = progress.mock.calls.map(([b]) => courierEvents.batchProgressPayload(b));
      expect(payloads[payloads.length - 1]).toEqual({
        batchId,
        status: "completed_with_errors",
        counts: { booked: 182, failed: 10, checking: 8, skipped: 0, pending: 0 },
      });
    });

    // The late replies to the timed-out requests change nothing and nothing is sent again
    await new Promise((r) => setTimeout(r, SLOW_MS));
    expect(creates).toHaveLength(TOTAL);
  }, 90000);
});
