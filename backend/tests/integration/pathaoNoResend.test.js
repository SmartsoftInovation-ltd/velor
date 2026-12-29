// Sprint 3 Task 10: reconcile, the sweeper and Check again never re-send an uncertain Pathao
// booking (PTH-004). Every Pathao host is mocked with nock; every request to it is counted.
const nock = require("nock");
const mongoose = require("mongoose");
const { useIntegrationApp } = require("../setup/integration");
const { api } = require("../helpers/api");
const { tenantFactory } = require("../factories");
const { createUserIn, tokenFor } = require("../helpers/auth");
const { testRedis } = require("../helpers/redis");
const { runForTenant } = require("../../src/tenancy/context");
const settings = require("../../src/settings/settings.service");
const Shipment = require("../../src/models/shipment.model");
const ShipmentEvent = require("../../src/models/shipmentEvent.model");
const CourierIntegrationState = require("../../src/models/courierIntegrationState.model");
const service = require("../../src/service/couriers/shipment.service");
const { processReconcileJob } = require("../../src/workers/courier.worker");
const { LOCK_KEY, sweepReconcile } = require("../../src/jobs/courierReconcileSweep.job");
const { TEST_CREDS } = require("../fixtures/pathao");
const { TEST_BASE_URL, TEST_KEYS } = require("../fixtures/steadfast");
const { useLogScan } = require("../helpers/pathaoLogScan");

useLogScan();

const HOST = "https://pathao.noresend.example";
const MIN = 60000;

describe("nothing re-sends a Pathao booking behind staff's back (Task 10)", () => {
  const app = useIntegrationApp();
  let tenant;
  let owner;
  let pathaoCalls;
  const { courierQueue } = require("../../src/queues/courier.queue");
  const inT = (fn) => runForTenant(tenant._id, fn);
  const asOwner = () => api(app.server, { token: tokenFor(owner), tenant: "pathaonoresend" });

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
    tenant = await tenantFactory.create({ slug: "pathaonoresend" });
    owner = await createUserIn(tenant, { owner: true });
    await settings.updateSection(tenant._id, "steadfast", {
      enabled: true, baseUrl: TEST_BASE_URL, apiKey: TEST_KEYS.apiKey, secretKey: TEST_KEYS.secretKey, courierV2: true,
    });
    await settings.updateSection(tenant._id, "pathao", { enabled: true, environment: "sandbox", storeId: "130820", ...TEST_CREDS });
    settings.clearSettingsCache();
    await Promise.all([Shipment.init(), ShipmentEvent.init(), CourierIntegrationState.init()]);
    // Any request to Pathao, whatever its path, is counted (and answered as if it booked)
    pathaoCalls = [];
    nock(HOST).persist().post(/.*/).reply(function reply(uri) {
      pathaoCalls.push(uri);
      return [200, {}];
    });
    nock(HOST).persist().get(/.*/).reply(function reply(uri) {
      pathaoCalls.push(uri);
      return [200, {}];
    });
  });
  afterEach(() => {
    nock.cleanAll();
    jest.restoreAllMocks();
  });

  let seq = 0;
  // Written directly and back-dated through the raw collection (timestamps would overwrite createdAt)
  const make = async ({ provider = "pathao", status = "booking", ago = 10 * MIN, ...over } = {}) => {
    seq += 1;
    const doc = await inT(() => Shipment.create({
      order: new mongoose.Types.ObjectId(),
      provider,
      invoice: `ORD-NR-${seq}`,
      status,
      active: true,
      recipient: { name: "Test Recipient", phone: "01712345678", address: "House 1, Road 2, Dhaka" },
      codAmount: 1250,
      ...(provider === "pathao" ? { storeId: "130820", weightKg: 0.5, itemType: "parcel", deliverySpeed: "normal", itemQuantity: 1 } : {}),
      ...over,
    }));
    const createdAt = new Date(Date.now() - ago);
    await Shipment.collection.updateOne({ _id: doc._id }, { $set: { createdAt } });
    return { ...doc.toObject(), createdAt };
  };
  const load = (id) => inT(() => Shipment.findById(id).lean());
  const jobs = async (name) =>
    (await courierQueue.getJobs(["waiting", "delayed", "active", "completed", "prioritized"])).filter((j) => j.name === name);
  // A booking whose run died: its lease and nextAt ran out long ago
  const crashed = () => make({ reconcile: { leaseUntil: new Date(Date.now() - 5 * MIN), nextAt: new Date(Date.now() - 5 * MIN) } });

  describe("reconcile", () => {
    it("a booking with an expired lease is parked as unknown_booking with its window; no Pathao request", async () => {
      const s = await crashed();
      const now = new Date();
      const out = await inT(() => service.reconcile(s._id, { now: () => now }));
      expect(out.result).toBe("awaiting");
      const after = await load(s._id);
      expect(after).toMatchObject({ status: "unknown_booking", active: true });
      expect(new Date(after.awaitingWebhookUntil).getTime()).toBe(now.getTime() + service.AWAIT_WEBHOOK_MS);
      expect(pathaoCalls).toEqual([]);
      expect(await jobs("await-webhook")).toHaveLength(1);
      expect(await jobs("reconcile")).toHaveLength(0);
      // Forced (Check again's path) or not, a second run neither calls Pathao nor queues again
      expect((await inT(() => service.reconcile(s._id, { force: true }))).result).toBe("awaiting");
      expect(pathaoCalls).toEqual([]);
      expect(await jobs("await-webhook")).toHaveLength(1);
    });

    it("a booking whose lease is live is still in flight: skipped as leased, untouched", async () => {
      const s = await make({ reconcile: { leaseUntil: new Date(Date.now() + 5 * MIN), nextAt: new Date(Date.now() + 5 * MIN) } });
      const out = await inT(() => service.reconcile(s._id));
      expect(out).toMatchObject({ result: "skipped", leased: true });
      expect((await load(s._id)).status).toBe("booking");
      expect(pathaoCalls).toEqual([]);
    });

    it("an unknown_booking saved without a window gets one and its webhook wait", async () => {
      const s = await make({ status: "unknown_booking" });
      const out = await inT(() => service.reconcile(s._id));
      expect(out.result).toBe("awaiting");
      expect((await load(s._id)).awaitingWebhookUntil).toBeInstanceOf(Date);
      expect(await jobs("await-webhook")).toHaveLength(1);
      expect(pathaoCalls).toEqual([]);
    });

    it("the worker treats awaiting as final: no follow-up reconcile", async () => {
      const s = await crashed();
      const out = await inT(() => processReconcileJob({ data: { shipmentId: String(s._id) } }));
      expect(out).toEqual({ result: "awaiting" });
      expect(await jobs("reconcile")).toHaveLength(0);
      expect((await load(s._id)).reconcile.nextAt).toBeNull();
    });
  });

  it("the sweeper picks a crashed Pathao booking once, reconcile parks it, and it is never swept again", async () => {
    const s = await crashed();
    const now = new Date();
    expect(await sweepReconcile({ now, redis: testRedis() })).toEqual({ result: "done", queued: 1 });
    const [job] = await jobs("reconcile");
    expect(job.data.shipmentId).toBe(String(s._id));
    await inT(() => processReconcileJob(job));
    expect((await load(s._id)).status).toBe("unknown_booking");

    await testRedis().del(LOCK_KEY);
    const later = new Date(now.getTime() + 60 * MIN);
    expect(await sweepReconcile({ now: later, redis: testRedis() })).toEqual({ result: "done", queued: 0 });
    expect(pathaoCalls).toEqual([]);
  });

  it("POST /shipments/:id/check on a Pathao booking is 422 ACTION_NOT_SUPPORTED and spends no slot", async () => {
    const s = await make({ status: "unknown_booking", awaitingWebhookUntil: new Date(Date.now() - MIN), ago: 40 * MIN });
    const res = await asOwner().post(`/shipments/${s._id}/check`).send({});
    expect(res.status).toBe(422);
    expect(res.body).toMatchObject({ code: "ACTION_NOT_SUPPORTED", message: "Use Resolve for this booking." });
    expect(pathaoCalls).toEqual([]);
    expect(await testRedis().keys("*check*")).toEqual([]);
  });

  describe("Needs attention", () => {
    const attention = async () => {
      const res = await asOwner().get("/shipments/attention?limit=100");
      expect(res.status).toBe(200);
      return Object.fromEntries(res.body.data.items.map((i) => [i.id, i]));
    };

    it("a Pathao unknown is absent inside its window and listed after it, with Resolve and no Check again", async () => {
      const inWindow = await make({ status: "unknown_booking", ago: 20 * MIN, awaitingWebhookUntil: new Date(Date.now() + 10 * MIN) });
      // Outside 30 minutes but its window was renewed (a second Book again timed out): still waiting
      const renewed = await make({ status: "unknown_booking", ago: 50 * MIN, awaitingWebhookUntil: new Date(Date.now() + 10 * MIN) });
      const due = await make({ status: "unknown_booking", ago: 31 * MIN, awaitingWebhookUntil: new Date(Date.now() - MIN) });
      const byId = await attention();
      expect(byId[String(inWindow._id)]).toBeUndefined();
      expect(byId[String(renewed._id)]).toBeUndefined();
      expect(byId[String(due._id)]).toMatchObject({ reason: "unknown", provider: "pathao" });
      expect(byId[String(due._id)].actions).toMatchObject({ canResolve: true, canCheck: false });
    });

    it("a Steadfast unknown keeps Check again and has no Resolve", async () => {
      const sf = await make({ provider: "steadfast", status: "unknown_booking", ago: 31 * MIN });
      const byId = await attention();
      expect(byId[String(sf._id)]).toMatchObject({ reason: "unknown" });
      expect(byId[String(sf._id)].actions).toMatchObject({ canCheck: true, canResolve: false });
    });
  });
});
