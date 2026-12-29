const fs = require("fs");
const path = require("path");
const nock = require("nock");
const { useWorkerEnv } = require("../helpers/workerEnv");
const { waitForJob, waitFor } = require("../helpers/wait");
const { tenantFactory } = require("../factories");
const { runForTenant } = require("../../src/tenancy/context");
const settings = require("../../src/settings/settings.service");
const { TEST_BASE_URL, TEST_KEYS, statusFixture } = require("../fixtures/steadfast");
require("../../src/models/user.model");
const Order = require("../../src/models/order.model");
const Shipment = require("../../src/models/shipment.model");
const ShipmentEvent = require("../../src/models/shipmentEvent.model");
const CourierWebhookEvent = require("../../src/models/courierWebhookEvent.model");
const CourierIntegrationState = require("../../src/models/courierIntegrationState.model");
const { listAttention } = require("../../src/service/couriers/shipmentQuery.service");
const { processWebhookEvent, reenqueueUnprocessed } = require("../../src/service/couriers/courierWebhook.service");
const { courierQueue, enqueueSync, enqueueWebhook, webhookJobId, payoutsJobId } = require("../../src/queues/courier.queue");
const { startCourierWorker, processWebhookJob } = require("../../src/workers/courier.worker");
const { parseWebhook } = require("../../src/service/couriers/providers/steadfast/steadfastWebhook");

const ORIGIN = new URL(TEST_BASE_URL).origin;
const MIN = 60000;
const CID = "12345";
const INVOICE = "INV-67890";
const STATUS = `/api/v1/status_by_cid/${CID}`;
const T1 = "2026-06-01 10:00:00"; // Dhaka wall time
const T2 = "2026-06-01 11:00:00";
const T3 = "2026-06-01 12:00:00";
const dhaka = (wall) => new Date(`${wall.replace(" ", "T")}+06:00`);
let seq = 0;

const fixtureBody = (name) =>
  JSON.parse(fs.readFileSync(path.join(__dirname, "../fixtures/steadfast/webhooks", `${name}.json`), "utf8")).body;

describe("courier worker: webhook processing", () => {
  const env = useWorkerEnv();
  let A;
  let B;
  const inA = (fn) => runForTenant(A._id, fn);
  const inB = (fn) => runForTenant(B._id, fn);
  const load = (id) => inA(() => Shipment.findById(id).lean());
  const rows = (id, type) => inA(() => ShipmentEvent.find({ shipment: id, ...(type ? { type } : {}) }).sort({ _id: 1 }).lean());
  const loadEvent = (id) => inA(() => CourierWebhookEvent.findById(id).lean());
  const process_ = (event, opts) => inA(() => processWebhookEvent(event._id, opts));
  const syncJobs = async () => (await courierQueue.getJobs(["waiting", "delayed", "active", "completed"])).filter((j) => j.name === "sync");

  beforeAll(() => {
    nock.disableNetConnect();
    nock.enableNetConnect(/127\.0\.0\.1|localhost/);
  });
  afterAll(async () => {
    nock.enableNetConnect();
    await courierQueue.close();
  });

  beforeEach(async () => {
    A = await tenantFactory.create({ slug: "shop-a" });
    B = await tenantFactory.create({ slug: "shop-b" });
    await settings.updateSection(A._id, "steadfast", {
      enabled: true, baseUrl: TEST_BASE_URL, apiKey: TEST_KEYS.apiKey, secretKey: TEST_KEYS.secretKey, courierV2: true,
    }, { allowReadOnly: true });
    settings.clearSettingsCache();
    await Promise.all([Shipment.init(), ShipmentEvent.init(), CourierWebhookEvent.init(), CourierIntegrationState.init()]);
  });
  afterEach(() => {
    nock.cleanAll();
    jest.restoreAllMocks();
    jest.spyOn(console, "log").mockImplementation(() => {});
    jest.spyOn(console, "error").mockImplementation(() => {});
    jest.spyOn(console, "warn").mockImplementation(() => {});
  });

  const make = async (over = {}, tenantRun = inA) => {
    seq += 1;
    const o = await tenantRun(() => Order.create({
      items: [{ name: "T-Shirt", quantity: 2, size: "L" }],
      totalAmount: 1000,
      finalAmount: 1060,
      paymentMethod: "cod",
      orderStatus: "Confirmed",
      invoiceId: `${INVOICE}-${seq}`,
      shippingInfo: { fullName: "Rahim Uddin", phone: "+880 1712-345678", address: "House 12, Road 5, Dhanmondi, Dhaka-1209" },
    }));
    const s = await tenantRun(() => Shipment.create({
      order: o._id,
      provider: "steadfast",
      invoice: INVOICE,
      status: "booked",
      active: true,
      providerStatus: "in_review",
      consignmentId: CID,
      trackingCode: "15BAEB8A",
      bookedAt: new Date(Date.now() - 3600000),
      recipient: { name: "Rahim Uddin", phone: "01712345678", address: "House 12, Road 5, Dhanmondi, Dhaka-1209" },
      codAmount: 1060,
      source: "dashboard",
      sync: { nextPollAt: new Date(Date.now() + 30 * MIN) },
      ...over,
    }));
    return s.toObject();
  };

  // An event stored exactly as the receiver stores it
  const hook = async (name, over = {}, { tenantRun = inA, authOk = true, receivedAt = new Date(Date.now() - 10 * MIN), ...rest } = {}) => {
    seq += 1;
    const body = { ...fixtureBody(name === "unknown_type" ? "unknown_type" : name), consignment_id: Number(CID), invoice: INVOICE, ...over };
    const p = parseWebhook(body);
    const e = await tenantRun(() => CourierWebhookEvent.create({
      provider: "steadfast",
      receivedAt,
      authOk,
      signatureOk: authOk,
      dedupeKey: `steadfast:test-${seq}`,
      headers: {},
      body,
      parsed: {
        notificationType: p.notificationType, consignmentId: p.consignmentId, invoice: p.invoice, status: p.status,
        deliveryCharge: p.deliveryCharge, codAmount: p.codAmount, updatedAt: p.updatedAt,
      },
      ...rest,
    }));
    return e.toObject();
  };

  it("1. delivery_status: charge and COD stored, one note, one webhook sync job; the status is not set; the sync reads it", async () => {
    const s = await make();
    const e = await hook("delivery_status", { status: "delivered", delivery_charge: 100, cod_amount: 1500, updated_at: T1 });
    const r = await process_(e);
    expect(r).toEqual({ result: "applied", shipmentId: String(s._id) });
    const doc = await load(s._id);
    expect(doc).toMatchObject({ status: "booked", deliveryCharge: 100, codCollected: 1500 });
    expect(doc.sync.providerUpdatedAt).toEqual(dhaka(T1));
    expect(doc.sync.lastWebhookAt).toBeInstanceOf(Date);
    const notes = await rows(s._id, "note");
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ source: "webhook", dedupeKey: `hook:${e.dedupeKey}` });
    expect(notes[0].text).toBe("Steadfast says: delivered — Parcel delivered to the customer.");
    const jobs = await syncJobs();
    expect(jobs).toHaveLength(1);
    expect(jobs[0].data).toMatchObject({ shipmentId: String(s._id), reason: "webhook" });
    expect(await loadEvent(e._id)).toMatchObject({ result: "applied", error: null });
    expect((await loadEvent(e._id)).processedAt).toBeInstanceOf(Date);

    // the queued sync reads Steadfast and only then does the status move
    nock(ORIGIN).get(STATUS).once().reply(200, statusFixture("delivered").body);
    env.track(startCourierWorker());
    const { state } = await waitForJob(courierQueue, jobs[0].id);
    expect(state).toBe("completed");
    expect((await load(s._id)).status).toBe("delivered");
  });

  it("1b. the webhook job reaches the processor through the worker (tenant from the job)", async () => {
    const s = await make();
    const e = await hook("delivery_status", { status: "pending", updated_at: T1 });
    nock(ORIGIN).get(STATUS).times(5).reply(200, statusFixture("pending").body); // the sync it queues
    expect(await inA(() => enqueueWebhook(e))).toBe(true);
    env.track(startCourierWorker());
    const { state, job } = await waitForJob(courierQueue, webhookJobId(e._id));
    expect(state).toBe("completed");
    expect(job.returnvalue).toEqual({ result: "applied" });
    expect(job.data.tenantId).toBe(String(A._id));
    expect((await load(s._id)).sync.lastWebhookAt).toBeInstanceOf(Date);
    expect(await processWebhookJob({ data: { eventId: "x" } }, { process: async () => ({ result: "stale", shipmentId: null }) })).toEqual({ result: "stale" });
  });

  it("2. an older delivery_status is stale: no charge write, no sync job", async () => {
    const s = await make({ sync: { providerUpdatedAt: dhaka(T2), nextPollAt: new Date(Date.now() + 30 * MIN) } });
    const e = await hook("delivery_status", { status: "delivered", delivery_charge: 100, cod_amount: 1500, updated_at: T1 });
    expect((await process_(e)).result).toBe("stale");
    expect(await load(s._id)).toMatchObject({ deliveryCharge: null, codCollected: null });
    expect(await rows(s._id)).toHaveLength(0);
    expect(await syncJobs()).toHaveLength(0);
    expect((await loadEvent(e._id)).result).toBe("stale");
  });

  it("2b. a new event then an older one: the older is stale", async () => {
    const s = await make();
    const newer = await hook("delivery_status", { status: "pending", updated_at: T2 });
    const older = await hook("delivery_status", { status: "pending", updated_at: T1 });
    expect((await process_(newer)).result).toBe("applied");
    expect((await process_(older)).result).toBe("stale");
    expect((await load(s._id)).sync.providerUpdatedAt).toEqual(dhaka(T2));
  });

  it("3. tracking_update twice (two events, same message and time) makes one tracking row; the text comes from the body", async () => {
    const s = await make();
    const a = await hook("tracking_update", { tracking_message: "Rider is nearby.", updated_at: T1 });
    const b = await hook("tracking_update", { tracking_message: "Rider is nearby.", updated_at: T1 });
    expect((await process_(a)).result).toBe("applied");
    expect((await process_(b)).result).toBe("duplicate");
    const t = await rows(s._id, "tracking");
    expect(t).toHaveLength(1);
    expect(t[0]).toMatchObject({ text: "Rider is nearby.", source: "webhook", dedupeKey: `tracking:${t[0].externalId}` });
    expect(t[0].externalId).toHaveLength(24);
    expect(t[0].occurredAt).toEqual(dhaka(T1));
    expect(await syncJobs()).toHaveLength(0);
  });

  it("4. consignment_update (cod_amount): note with names only, service alert, sync job, no value anywhere", async () => {
    const s = await make();
    const e = await hook("consignment_update", { changed: ["cod_amount"], values: { cod_amount: "SECRET-VALUE-999" }, updated_at: T1 });
    const log = jest.spyOn(console, "log");
    const warn = jest.spyOn(console, "warn");
    expect((await process_(e)).result).toBe("applied");
    const doc = await load(s._id);
    expect(doc.serviceAlert).toMatchObject({ code: "CONSIGNMENT_CHANGED", message: "COD changed at Steadfast. Check the order." });
    const notes = await rows(s._id, "note");
    expect(notes).toHaveLength(1);
    expect(notes[0].text).toBe("Changed at Steadfast: cod_amount");
    expect(await syncJobs()).toHaveLength(1);
    expect(JSON.stringify([doc, notes, log.mock.calls, warn.mock.calls])).not.toContain("SECRET-VALUE-999");
    // a non-COD change leaves the alert alone
    const s2 = await make({ consignmentId: "777", invoice: "INV-777" });
    const e2 = await hook("consignment_update", { consignment_id: 777, invoice: "INV-777", changed: ["cus_address"], updated_at: T1 });
    await process_(e2);
    expect((await load(s2._id)).serviceAlert ?? null).toBeNull();
  });

  it("5. cancel_request stores providerCancelRequest and the shipment shows in Needs Attention", async () => {
    const s = await make();
    const e = await hook("cancel_request", { updated_at: T1 });
    expect((await process_(e)).result).toBe("applied");
    const doc = await load(s._id);
    expect(doc.providerCancelRequest).toMatchObject({ externalId: "77", reasonId: "3", note: "Customer refused", verifyStatus: "pending" });
    expect(doc.providerCancelRequest.requestedAt).toEqual(dhaka(T1));
    expect(doc.providerCancelRequest.syncedAt).toBeInstanceOf(Date);
    expect(await rows(s._id, "provider_cancel_request")).toHaveLength(1);
    const list = await inA(() => listAttention({ reason: "provider-cancel-request" }));
    expect(JSON.stringify(list)).toContain(String(s._id));
  });

  it("6. return_request: approved sets the status; an invalid status keeps it; a null returnRequest gets the whole subdoc", async () => {
    const s = await make({ returnRequest: { externalId: null, status: "pending", reason: "x", at: new Date() } });
    const ok = await hook("return_request", { status: "approved", updated_at: T1 });
    expect((await process_(ok)).result).toBe("applied");
    expect((await load(s._id)).returnRequest).toMatchObject({ externalId: "5", status: "approved" });
    const weird = await hook("return_request", { return_request_id: 9, status: "weird", updated_at: T2 });
    expect((await process_(weird)).result).toBe("applied");
    expect((await load(s._id)).returnRequest).toMatchObject({ externalId: "9", status: "approved" });
    expect(await rows(s._id, "return_status")).toHaveLength(2);

    // started in the Steadfast portal: returnRequest is null
    const s2 = await make({ consignmentId: "888", invoice: "INV-888" });
    const e = await hook("return_request", { consignment_id: 888, invoice: "INV-888", status: "weird", updated_at: T1 });
    expect((await process_(e)).result).toBe("applied");
    expect((await load(s2._id)).returnRequest).toMatchObject({ externalId: "5", status: "pending" });
    expect((await load(s2._id)).returnRequest.syncedAt).toBeInstanceOf(Date);
  });

  it("7. payment_request queues one payouts-sync job per 10-minute slot; two in a slot make one", async () => {
    const now = new Date("2026-06-01T12:03:00Z");
    const slot = `hook-${Math.floor(now.getTime() / (10 * MIN))}`;
    const a = await hook("payment_request");
    const b = await hook("payment_request", { payment_request_id: "SFC-2" });
    expect(await process_(a, { now: () => now })).toEqual({ result: "applied", shipmentId: null });
    expect((await process_(b, { now: () => new Date(now.getTime() + 2 * MIN) })).result).toBe("applied");
    const jobs = (await courierQueue.getJobs(["waiting", "delayed", "active"])).filter((j) => j.name === "payouts-sync");
    expect(jobs).toHaveLength(1);
    expect(jobs[0].id).toBe(payoutsJobId(A._id, slot));
    expect(jobs[0].id).toBe(`payouts-sync-${A._id}-${slot}`);
    expect(jobs[0].opts.attempts).toBe(3);
  });

  it("8. pickup_request is ignored, an unknown type is unrecognised, a missing shipment is ignored with none", async () => {
    const s = await make();
    const pickup = await hook("pickup_request");
    expect(await process_(pickup)).toEqual({ result: "ignored", shipmentId: null });
    const unknown = await hook("unknown_type");
    expect(await process_(unknown)).toEqual({ result: "unrecognised", shipmentId: null });
    const none = await hook("delivery_status", { consignment_id: 55555, invoice: "NOPE", status: "delivered", updated_at: T1 });
    expect(await process_(none)).toEqual({ result: "ignored", shipmentId: null });
    expect(await rows(s._id)).toHaveLength(0);
    for (const e of [pickup, unknown, none]) expect((await loadEvent(e._id)).processedAt).toBeInstanceOf(Date);
  });

  it("8b. the shipment is found by invoice when the consignment id is unknown", async () => {
    const s = await make();
    const e = await hook("tracking_update", { consignment_id: 4040404, tracking_message: "Hub scan", updated_at: T1 });
    expect((await process_(e)).shipmentId).toBe(String(s._id));
  });

  it("9. a delivered shipment told cancelled: note, sync job; after the sync it is still delivered with the regression note", async () => {
    const s = await make({ status: "delivered", providerStatus: "delivered", active: false, sync: { nextPollAt: new Date(Date.now() + 60 * MIN), finalAt: new Date() } });
    const e = await hook("delivery_status", { status: "cancelled", updated_at: T1 });
    expect((await process_(e)).result).toBe("applied");
    expect(await rows(s._id, "note")).toHaveLength(1);
    const jobs = await syncJobs();
    expect(jobs).toHaveLength(1);
    nock(ORIGIN).get(STATUS).once().reply(200, statusFixture("cancelled").body);
    env.track(startCourierWorker());
    await waitForJob(courierQueue, jobs[0].id);
    expect((await load(s._id)).status).toBe("delivered");
    const notes = await rows(s._id, "note");
    expect(notes.some((n) => /kept delivered/.test(n.text))).toBe(true);
  });

  it("9b. a shipment whose polling has stopped is not revived: no sync job, nextPollAt stays null", async () => {
    const s = await make({ status: "delivered", providerStatus: "delivered", active: false, sync: { nextPollAt: null, finalAt: new Date(Date.now() - 9 * 86400000) } });
    const e = await hook("delivery_status", { status: "delivered", delivery_charge: 80, updated_at: T1 });
    expect((await process_(e)).result).toBe("applied");
    const doc = await load(s._id);
    expect(doc.deliveryCharge).toBe(80);
    expect(await syncJobs()).toHaveLength(0);
    expect(doc.sync.nextPollAt ?? null).toBeNull();
    // and the claim itself is conditional, whoever calls enqueueSync
    const stopped = await load(s._id);
    expect(await inA(() => enqueueSync(stopped, { reason: "webhook" }))).toBe(true);
    expect((await load(s._id)).sync.nextPollAt ?? null).toBeNull();
  });

  it("10. the same event twice: the second returns the stored result and writes nothing", async () => {
    const s = await make();
    const e = await hook("tracking_update", { tracking_message: "Hub scan", updated_at: T1 });
    expect(await process_(e)).toEqual({ result: "applied", shipmentId: String(s._id) });
    const spy = jest.spyOn(ShipmentEvent, "create");
    const update = jest.spyOn(Shipment, "findOneAndUpdate");
    expect(await process_(e)).toEqual({ result: "applied", shipmentId: String(s._id) });
    expect(spy).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
    expect(await rows(s._id, "tracking")).toHaveLength(1);
  });

  it("11. a throw: result error, processedAt stays null, the job fails; the retry applies it", async () => {
    const s = await make();
    const e = await hook("delivery_status", { status: "pending", delivery_charge: 55, updated_at: T1 });
    jest.spyOn(Shipment, "findOneAndUpdate").mockImplementationOnce(() => { throw new Error("mongo down 01712345678"); });
    await expect(process_(e)).rejects.toThrow("Webhook processing failed");
    const failed = await loadEvent(e._id);
    expect(failed).toMatchObject({ result: "error", error: "Processing failed", processedAt: null });
    expect(JSON.stringify(console.warn.mock.calls)).not.toContain("01712345678");
    expect((await load(s._id)).deliveryCharge ?? null).toBeNull();

    expect((await process_(e)).result).toBe("applied");
    expect(await loadEvent(e._id)).toMatchObject({ result: "applied", error: null });
    expect((await load(s._id)).deliveryCharge).toBe(55);
  });

  it("11b. through BullMQ: the failed attempt leaves the job with a retry left, and the retry applies", async () => {
    const s = await make();
    const e = await hook("delivery_status", { status: "pending", delivery_charge: 55, updated_at: T1 });
    nock(ORIGIN).get(STATUS).times(5).reply(200, statusFixture("pending").body); // the sync the retry queues
    jest.spyOn(Shipment, "findOneAndUpdate").mockImplementationOnce(() => { throw new Error("boom"); });
    await inA(() => enqueueWebhook(e));
    env.track(startCourierWorker());
    await waitFor(async () => {
      const ev = await loadEvent(e._id);
      if (ev.result !== "error") throw new Error("not failed yet");
    });
    const job = await courierQueue.getJob(webhookJobId(e._id));
    expect(job.opts.attempts).toBe(3);
    expect((await loadEvent(e._id)).processedAt).toBeNull();
    // the retry (30 s backoff in production) is run by hand here
    expect((await process_(e)).result).toBe("applied");
    expect((await load(s._id)).deliveryCharge).toBe(55);
  });

  it("11c. a failure while writing the note: the retry is applied, one note, one sync request", async () => {
    const s = await make();
    const e = await hook("delivery_status", { status: "pending", delivery_charge: 55, updated_at: T1 });
    jest.spyOn(ShipmentEvent, "create").mockImplementationOnce(() => { throw new Error("write failed"); });
    await expect(process_(e)).rejects.toThrow("Webhook processing failed");
    expect(await loadEvent(e._id)).toMatchObject({ result: "error", processedAt: null });
    expect(await syncJobs()).toHaveLength(0);
    expect((await process_(e)).result).toBe("applied");
    expect(await rows(s._id, "note")).toHaveLength(1);
    expect(await syncJobs()).toHaveLength(1);
    expect((await load(s._id)).sync.providerUpdatedAt).toEqual(dhaka(T1));
  });

  it("12. reenqueueUnprocessed picks only old, never-started, authorized events", async () => {
    const now = new Date();
    await make();
    const old = await hook("delivery_status", { status: "pending", updated_at: T1 }, { receivedAt: new Date(now.getTime() - 3 * MIN) });
    await hook("delivery_status", { status: "pending", updated_at: T2 }, { receivedAt: new Date(now.getTime() - 30000) });
    await hook("delivery_status", { status: "pending", updated_at: T3 }, { authOk: false, receivedAt: new Date(now.getTime() - 5 * MIN), result: "unauthorized", processedAt: now });
    await hook("delivery_status", { status: "pending", updated_at: T3 }, { receivedAt: new Date(now.getTime() - 5 * MIN), result: "error", error: "Processing failed" });
    await hook("tracking_update", { tracking_message: "x" }, { receivedAt: new Date(now.getTime() - 5 * MIN), result: "applied", processedAt: now });
    expect(await inA(() => reenqueueUnprocessed({ now }))).toBe(1);
    const jobs = (await courierQueue.getJobs(["waiting", "delayed", "active"])).filter((j) => j.name === "webhook");
    expect(jobs.map((j) => j.id)).toEqual([webhookJobId(old._id)]);
    expect(await inA(() => reenqueueUnprocessed({ now, limit: 1 }))).toBe(1); // same job id: no second job
    expect((await courierQueue.getJobs(["waiting", "delayed"])).filter((j) => j.name === "webhook")).toHaveLength(1);
  });

  it("13. an event in tenant A never touches tenant B's shipment with the same consignment id", async () => {
    const sB = await make({}, inB);
    const sA = await make();
    const e = await hook("delivery_status", { status: "delivered", delivery_charge: 100, cod_amount: 1500, updated_at: T1 });
    expect((await process_(e)).shipmentId).toBe(String(sA._id));
    expect(await inB(() => Shipment.findById(sB._id).lean())).toMatchObject({ deliveryCharge: null, codCollected: null });
    expect(await inB(() => ShipmentEvent.countDocuments({}))).toBe(0);
    // an event in A for a consignment only B has: ignored
    await inA(() => Shipment.deleteMany({}));
    const e2 = await hook("tracking_update", { tracking_message: "Hub", updated_at: T2 });
    expect(await process_(e2)).toEqual({ result: "ignored", shipmentId: null });
  });

  describe("Sprint 6 T4: ordering and merges", () => {
    const attention = async () => JSON.stringify(await inA(() => listAttention({ reason: "provider-cancel-request" })));

    it("T4-6. a cancel_request replayed after the nightly marked it approved is stale; a newer one merges and keeps approved", async () => {
      const s = await make({
        providerCancelRequest: { externalId: "77", reasonId: "3", reason: "From the listing", note: "Customer refused", verifyStatus: "approved", requestedAt: dhaka(T2), syncedAt: new Date() },
      });
      const before = await attention();
      const replay = await hook("cancel_request", { verify_status: "pending", updated_at: T1 });
      expect((await process_(replay)).result).toBe("stale");
      const doc = await load(s._id);
      expect(doc.providerCancelRequest).toMatchObject({ externalId: "77", verifyStatus: "approved", requestedAt: dhaka(T2) });
      expect(await rows(s._id)).toHaveLength(0);
      expect(await attention()).toBe(before);
      expect((await loadEvent(replay._id)).result).toBe("stale");

      // the same time again is stale too (<=)
      expect((await process_(await hook("cancel_request", { updated_at: T2 }))).result).toBe("stale");

      const newer = await hook("cancel_request", { cancel_request_id: 77, note: "Customer moved", verify_status: "pending", updated_at: T3 });
      expect((await process_(newer)).result).toBe("applied");
      const merged = (await load(s._id)).providerCancelRequest;
      expect(merged).toMatchObject({ externalId: "77", verifyStatus: "approved", note: "Customer moved", reason: "From the listing", reasonId: "3" });
      expect(typeof merged.externalId).toBe("string");
      expect(await rows(s._id, "provider_cancel_request")).toHaveLength(1);
      expect(await attention()).not.toContain(String(s._id));
    });

    it("T4-6b. a closed request stays closed for its own id and reopens only for a new id; rejected is never reset", async () => {
      const s = await make({ providerCancelRequest: { externalId: "77", verifyStatus: "closed", requestedAt: dhaka(T1), syncedAt: new Date() } });
      await process_(await hook("cancel_request", { verify_status: "pending", updated_at: T2 }));
      expect((await load(s._id)).providerCancelRequest).toMatchObject({ externalId: "77", verifyStatus: "closed" });
      await process_(await hook("cancel_request", { cancel_request_id: 78, verify_status: null, updated_at: T3 }));
      expect((await load(s._id)).providerCancelRequest).toMatchObject({ externalId: "78", verifyStatus: "pending", requestedAt: dhaka(T3) });

      const r = await make({ consignmentId: "999", invoice: "INV-999", providerCancelRequest: { externalId: "5", verifyStatus: "rejected", requestedAt: dhaka(T1) } });
      await process_(await hook("cancel_request", { consignment_id: 999, invoice: "INV-999", cancel_request_id: 5, verify_status: "pending", updated_at: T2 }));
      expect((await load(r._id)).providerCancelRequest.verifyStatus).toBe("rejected");
    });

    it("T4-7. a COD change on a shipment that already has a service alert keeps the alert and adds the note", async () => {
      const at = new Date(Date.now() - 5 * MIN);
      const s = await make({ serviceAlert: { code: "COURIER_ADDRESS", message: "Earlier alert text", at } });
      const e = await hook("consignment_update", { changed: ["cod_amount"], updated_at: T1 });
      expect((await process_(e)).result).toBe("applied");
      const doc = await load(s._id);
      expect(doc.serviceAlert).toEqual({ code: "COURIER_ADDRESS", message: "Earlier alert text", at });
      const notes = await rows(s._id, "note");
      expect(notes).toHaveLength(1);
      expect(notes[0].text).toBe("Changed at Steadfast: cod_amount");
    });
  });

  it("14. an event that is not authorized is never processed", async () => {
    const s = await make();
    const e = await hook("delivery_status", { status: "delivered", delivery_charge: 9, updated_at: T1 }, { authOk: false });
    expect((await process_(e)).result).toBe("ignored");
    expect((await load(s._id)).deliveryCharge ?? null).toBeNull();
    expect(await process_({ _id: "64b000000000000000000000" })).toEqual({ result: "ignored", shipmentId: null });
  });
});
