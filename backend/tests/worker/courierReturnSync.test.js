const nock = require("nock");
const { useWorkerEnv } = require("../helpers/workerEnv");
const { waitForJob } = require("../helpers/wait");
const { tenantFactory } = require("../factories");
const { runForTenant } = require("../../src/tenancy/context");
const settings = require("../../src/settings/settings.service");
const { TEST_BASE_URL, TEST_KEYS, loadFixture } = require("../fixtures/steadfast");
require("../../src/models/user.model");
const Order = require("../../src/models/order.model");
const Shipment = require("../../src/models/shipment.model");
const ShipmentEvent = require("../../src/models/shipmentEvent.model");
const CourierIntegrationState = require("../../src/models/courierIntegrationState.model");
const { listAttention } = require("../../src/service/couriers/shipmentQuery.service");
const { syncReturnRequests, syncParcelStates } = require("../../src/service/couriers/courierReturn.service");
const { courierQueue, enqueueTenantSync, tenantSyncJobId, dhakaDaySlot } = require("../../src/queues/courier.queue");
const { startCourierWorker } = require("../../src/workers/courier.worker");

const ORIGIN = new URL(TEST_BASE_URL).origin;
const RETURNS = "/api/v1/get_return_requests";
const states = (name) => new RegExp(`/api/v1/parcel_states/${name}`);
let seq = 0;

const returnRow = (id, consignmentId, status, over = {}) => ({
  id, consignment_id: consignmentId, invoice: `X-${id}`, status, reason: null, updated_at: "2026-09-22 09:00:00", ...over,
});
const listBody = (rows) => ({ status: 200, data: rows });
const parcelBody = (rows, last = 1) => ({ status: 200, data: rows, meta: { last_page: last, current_page: 1, per_page: 100 } });

describe("courier worker: returns-sync and parcel-states-sync", () => {
  const env = useWorkerEnv();
  let A;
  const inA = (fn) => runForTenant(A._id, fn);
  const load = (id) => inA(() => Shipment.findById(id).lean());
  const rows = (id, type) => inA(() => ShipmentEvent.find({ shipment: id, type }).sort({ _id: 1 }).lean());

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
    await settings.updateSection(A._id, "steadfast", {
      enabled: true, baseUrl: TEST_BASE_URL, apiKey: TEST_KEYS.apiKey, secretKey: TEST_KEYS.secretKey, courierV2: true,
    }, { allowReadOnly: true });
    settings.clearSettingsCache();
    await Promise.all([Shipment.init(), ShipmentEvent.init(), CourierIntegrationState.init()]);
  });
  afterEach(() => nock.cleanAll());

  const make = async (over = {}) => {
    seq += 1;
    const order = await inA(() => Order.create({
      items: [{ name: "T-Shirt", quantity: 1, size: "L" }],
      totalAmount: 500,
      finalAmount: 500,
      paymentMethod: "cod",
      orderStatus: "Shipped",
      invoiceId: `INV-R-${seq}`,
      shippingInfo: { fullName: "Rahim Uddin", phone: "+880 1712-345678", address: "House 12, Dhaka-1209" },
      ...(over.orderCourier ? { courier: over.orderCourier } : {}),
    }));
    const { orderCourier, ...rest } = over;
    const s = await inA(() => Shipment.create({
      order: order._id,
      provider: "steadfast",
      invoice: `INV-R-${seq}`,
      status: "in_transit",
      active: true,
      providerStatus: "pending",
      consignmentId: String(5000 + seq),
      trackingCode: "TRK",
      bookedAt: new Date(Date.now() - 3600000),
      recipient: { name: "Rahim Uddin", phone: "01712345678", address: "House 12, Dhaka-1209" },
      codAmount: 500,
      source: "dashboard",
      ...rest,
    }));
    return s.toObject();
  };
  const runJob = async (name, slot = dhakaDaySlot()) => {
    env.track(startCourierWorker());
    expect(await enqueueTenantSync(name, { slot, tenantId: A._id })).toBe(true);
    return waitForJob(courierQueue, tenantSyncJobId(name, A._id, slot), { states: ["completed", "failed", "delayed"] });
  };
  const quiet = () => {
    nock(ORIGIN).get(states("in_review")).query(true).reply(200, parcelBody([]));
    nock(ORIGIN).get(states("delivery_processing")).query(true).reply(200, parcelBody([]));
  };

  it("9. returns-sync pages the list, moves the matched recall once, links a null id by consignment and ignores the rest", async () => {
    const a = await make({ returnRequest: { externalId: "11", status: "pending", at: new Date() } });
    const b = await make({ returnRequest: { externalId: null, status: "pending", at: new Date() } });
    const page1 = [returnRow(11, Number(a.consignmentId), "approved"), returnRow(12, Number(b.consignmentId), "pending")];
    for (let i = 0; i < 8; i += 1) page1.push(returnRow(100 + i, 9000 + i, "pending"));
    nock(ORIGIN).get(RETURNS).query({ page: "1" }).reply(200, listBody(page1));
    nock(ORIGIN).get(RETURNS).query({ page: "2" }).reply(200, listBody([returnRow(200, 9100, "pending"), returnRow(201, 9101, "completed")]));

    const { state, job } = await runJob("returns-sync");
    expect(state).toBe("completed");
    expect(job.returnvalue).toMatchObject({ result: "done", seen: 12, updated: 2 });

    const da = await load(a._id);
    expect(da.returnRequest).toMatchObject({ externalId: "11", status: "approved" });
    expect(da.returnRequest.syncedAt).toBeInstanceOf(Date);
    const ra = await rows(a._id, "return_status");
    expect(ra).toHaveLength(1);
    expect(ra[0].text).toBe("Recall approved");
    expect((await load(b._id)).returnRequest).toMatchObject({ externalId: "12", status: "pending" });
    expect(await rows(b._id, "return_status")).toHaveLength(0);
    expect(await inA(() => Shipment.countDocuments({}))).toBe(2);

    nock(ORIGIN).get(RETURNS).query({ page: "1" }).reply(200, listBody(page1));
    nock(ORIGIN).get(RETURNS).query({ page: "2" }).reply(200, listBody([returnRow(200, 9100, "pending")]));
    const again = await inA(() => syncReturnRequests({}));
    expect(again).toMatchObject({ updated: 0 });
    expect(await rows(a._id, "return_status")).toHaveLength(1);
  });

  it("9b. a shipment with no recall of ours takes the whole subdoc from Steadfast; an unknown status is ignored", async () => {
    const a = await make();
    const b = await make({ returnRequest: { externalId: "5", status: "pending", at: new Date() } });
    nock(ORIGIN).get(RETURNS).query(true).reply(200, listBody([
      returnRow(30, Number(a.consignmentId), "pending"),
      returnRow(5, Number(b.consignmentId), "weird"),
    ]));
    const out = await inA(() => syncReturnRequests({}));
    expect(out).toMatchObject({ seen: 2, updated: 1 });
    expect((await load(a._id)).returnRequest).toMatchObject({ externalId: "30", status: "pending" });
    expect((await load(b._id)).returnRequest.status).toBe("pending");
  });

  it("10. parcel-states-sync sets the Steadfast cancel request once, and an empty list later closes it", async () => {
    const s = await make({ consignmentId: "1424107", status: "booked", providerStatus: "in_review" });
    const f = loadFixture("parcel_states.return_requests");
    nock(ORIGIN).get(states("return_requests")).query(true).reply(200, f.body);
    quiet();
    const first = await runJob("parcel-states-sync", "20261225");
    expect(first.state).toBe("completed");
    expect(first.job.returnvalue).toMatchObject({ result: "done", cancelRequests: 1, closed: 0, trackingCodes: 0 });

    const doc = await load(s._id);
    expect(doc.providerCancelRequest).toMatchObject({ externalId: "77", verifyStatus: "pending", reason: "Customer refused" });
    expect(await rows(s._id, "provider_cancel_request")).toHaveLength(1);
    expect((await inA(() => listAttention({ reason: "provider-cancel-request" }))).items).toHaveLength(1);

    nock(ORIGIN).get(states("return_requests")).query(true).reply(200, f.body);
    quiet();
    await inA(() => syncParcelStates({}));
    expect(await rows(s._id, "provider_cancel_request")).toHaveLength(1);

    nock(ORIGIN).get(states("return_requests")).query(true).reply(200, parcelBody([]));
    quiet();
    const out = await inA(() => syncParcelStates({}));
    expect(out).toMatchObject({ cancelRequests: 0, closed: 1 });
    expect((await load(s._id)).providerCancelRequest.verifyStatus).toBe("closed");
    expect((await inA(() => listAttention({ reason: "provider-cancel-request" }))).items).toHaveLength(0);
  });

  it("10b. a status the webhook already set is kept; a listing cut by maxPages closes nothing", async () => {
    const s = await make({
      consignmentId: "1424107",
      providerCancelRequest: { externalId: "77", verifyStatus: "approved", requestedAt: new Date() },
    });
    const gone = await make({ providerCancelRequest: { externalId: "88", verifyStatus: "pending", requestedAt: new Date() } });
    const f = loadFixture("parcel_states.return_requests");
    f.body.meta.last_page = 3;
    nock(ORIGIN).get(states("return_requests")).query(true).reply(200, f.body);
    quiet();
    const out = await inA(() => syncParcelStates({ maxPages: 1 }));
    expect(out.closed).toBe(0);
    expect((await load(s._id)).providerCancelRequest.verifyStatus).toBe("approved");
    expect((await load(gone._id)).providerCancelRequest.verifyStatus).toBe("pending");
  });

  it("10c. a webhook-stored request (fallback id, approved, with a note) keeps its status and note; the real id is adopted", async () => {
    const s = await make({
      consignmentId: "1424107",
      providerCancelRequest: { externalId: "64b000000000000000000009", verifyStatus: "approved", note: "from webhook", reason: "webhook reason", requestedAt: new Date() },
    });
    const f = loadFixture("parcel_states.return_requests");
    nock(ORIGIN).get(states("return_requests")).query(true).reply(200, f.body);
    quiet();
    await inA(() => syncParcelStates({}));
    const r = (await load(s._id)).providerCancelRequest;
    expect(r).toMatchObject({ externalId: "77", verifyStatus: "approved", note: "from webhook" });
    expect((await inA(() => listAttention({ reason: "provider-cancel-request" }))).items).toHaveLength(0);
  });

  // Sprint 6 T4 (F13): a closed request stays closed for its own id; only a new request id reopens it
  it("10d. a closed request listed again stays closed; a new request id reopens it, and its close writes a second close event", async () => {
    const s = await make({ consignmentId: "1424107" });
    const f = loadFixture("parcel_states.return_requests");
    const cycle = async (body) => {
      nock(ORIGIN).get(states("return_requests")).query(true).reply(200, body);
      quiet();
      await inA(() => syncParcelStates({ now: () => new Date() }));
      await new Promise((r) => setTimeout(r, 5));
    };
    const closes = async () => (await rows(s._id, "provider_cancel_request")).filter((e) => /closed/.test(e.text));
    await cycle(f.body);
    await cycle(parcelBody([]));
    await cycle(f.body);
    expect((await load(s._id)).providerCancelRequest).toMatchObject({ externalId: "77", verifyStatus: "closed" });
    await cycle(parcelBody([]));
    expect(await closes()).toHaveLength(1);

    const fresh = { ...f.body, data: [{ ...f.body.data[0], request_id: 78 }] };
    await cycle(fresh);
    expect((await load(s._id)).providerCancelRequest).toMatchObject({ externalId: "78", verifyStatus: "pending" });
    await cycle(parcelBody([]));
    expect((await load(s._id)).providerCancelRequest.verifyStatus).toBe("closed");
    expect(await closes()).toHaveLength(2);
  });

  it("11. adopted shipments get their tracking code, and an order that has one keeps it", async () => {
    const a = await make({ consignmentId: "1424107", trackingCode: null });
    const b = await make({ consignmentId: "1424108", trackingCode: null, orderCourier: { trackingId: "KEEP-ME" } });
    const f = loadFixture("parcel_states.in_review");
    nock(ORIGIN).get(states("return_requests")).query(true).reply(200, parcelBody([]));
    nock(ORIGIN).get(states("in_review")).query(true).reply(200, f.body);
    nock(ORIGIN).get(states("delivery_processing")).query(true).reply(200, parcelBody([]));
    const { job } = await runJob("parcel-states-sync", "20261226");
    expect(job.returnvalue).toMatchObject({ trackingCodes: 2 });
    expect((await load(a._id)).trackingCode).toBe("15BAEB8A");
    expect((await load(b._id)).trackingCode).toBe("25CAEB9B");
    expect((await inA(() => Order.findById(a.order).lean())).courier.trackingId).toBe("15BAEB8A");
    expect((await inA(() => Order.findById(b.order).lean())).courier.trackingId).toBe("KEEP-ME");
  });

  it("12. job ids carry no colon, the data is the tenant only, and a Steadfast 503 fails the job for BullMQ to retry", async () => {
    const day = dhakaDaySlot();
    expect(tenantSyncJobId("returns-sync", A._id, day)).toBe(`returns-sync-${A._id}-${day}`);
    expect(tenantSyncJobId("parcel-states-sync", A._id, day)).not.toContain(":");
    expect(day).toMatch(/^\d{8}$/);

    nock(ORIGIN).get(RETURNS).query(true).times(5).reply(503, { message: "down" });
    const { state, job } = await runJob("returns-sync", day);
    expect(job.id).toBe(`returns-sync-${A._id}-${day}`);
    expect(job.data).toEqual({ tenantId: String(A._id) });
    expect(job.opts.attempts).toBe(3);
    expect(state).toBe("delayed");
    expect(job.attemptsMade).toBe(1);
  });

  it("12b. a store whose keys failed defers the job without calling Steadfast", async () => {
    await inA(() => CourierIntegrationState.updateOne({ provider: "steadfast" }, { $set: { authStatus: "failed" } }, { upsert: true }));
    const read = nock(ORIGIN).get(RETURNS).query(true).reply(200, listBody([]));
    const { state, job } = await runJob("returns-sync", "20261227");
    expect(state).toBe("completed");
    expect(job.returnvalue).toMatchObject({ result: "deferred" });
    expect(read.isDone()).toBe(false);
  });
});
