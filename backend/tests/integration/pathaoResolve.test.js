// Sprint 3 Task 11 (PH2, PFR-SH6): staff resolve a Pathao booking Pathao never confirmed, either
// with the consignment id they found ("found it") or by sending it again once ("book again").
// Every Pathao host is mocked with nock; every create_order is counted.
const nock = require("nock");
const mongoose = require("mongoose");
const { useIntegrationApp } = require("../setup/integration");
const { api } = require("../helpers/api");
const { tenantFactory } = require("../factories");
const { createUserIn, tokenFor } = require("../helpers/auth");
const { testRedis } = require("../helpers/redis");
const { runForTenant } = require("../../src/tenancy/context");
const settings = require("../../src/settings/settings.service");
const Order = require("../../src/models/order.model");
const Shipment = require("../../src/models/shipment.model");
const ShipmentEvent = require("../../src/models/shipmentEvent.model");
const CourierBatch = require("../../src/models/courierBatch.model");
const CourierIntegrationState = require("../../src/models/courierIntegrationState.model");
const service = require("../../src/service/couriers/shipment.service");
const { TEST_CREDS, loadFixture } = require("../fixtures/pathao");
const { TEST_BASE_URL, TEST_KEYS } = require("../fixtures/steadfast");
const { useLogScan } = require("../helpers/pathaoLogScan");

useLogScan();

const HOST = "https://pathao.resolve.example";
const ORDERS = "/aladdin/api/v1/orders";
const TOKEN = "/aladdin/api/v1/issue-token";
const INFO = (cid) => `/aladdin/api/v1/orders/${cid}/info`;
const FIXTURE = loadFixture("create-order");
const ORDER_INFO = loadFixture("order-info");
const MIN = 60000;

const matchingOrder = (over = {}) => ({
  items: [{ name: "Test item", quantity: 1 }],
  totalAmount: 1250,
  finalAmount: 1250,
  paymentMethod: "cod",
  orderStatus: "Confirmed",
  invoiceId: "ORD-TEST-0001",
  shippingInfo: { fullName: "Test Recipient", phone: "01712345678", address: "House 1, Road 2, Dhanmondi, Dhaka" },
  ...over,
});

describe("resolve an unconfirmed Pathao booking (Task 11)", () => {
  const app = useIntegrationApp();
  let tenant;
  let owner;
  let actor;
  let creates;
  const { courierQueue } = require("../../src/queues/courier.queue");
  const inT = (fn) => runForTenant(tenant._id, fn);
  const as = (user = owner) => api(app.server, { token: tokenFor(user), tenant: "pathaoresolve" });
  const resolve = (id, body, user) => as(user).post(`/shipments/${id}/resolve`).send(body);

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
    process.env.COURIER_PATHAO_RPM_PER_KEY = "100000";
    tenant = await tenantFactory.create({ slug: "pathaoresolve" });
    owner = await createUserIn(tenant, { owner: true });
    actor = { id: owner._id, name: "Owner" };
    await settings.updateSection(tenant._id, "steadfast", {
      enabled: true, baseUrl: TEST_BASE_URL, apiKey: TEST_KEYS.apiKey, secretKey: TEST_KEYS.secretKey, courierV2: true,
    });
    await settings.updateSection(tenant._id, "pathao", { enabled: true, environment: "sandbox", storeId: "130820", ...TEST_CREDS });
    settings.clearSettingsCache();
    await Promise.all([Shipment.init(), ShipmentEvent.init(), CourierIntegrationState.init(), CourierBatch.init()]);
    creates = [];
  });
  afterEach(() => {
    nock.cleanAll();
    jest.restoreAllMocks();
    delete process.env.COURIER_PATHAO_RPM_PER_KEY;
  });

  const mockToken = () => nock(HOST).persist().post(TOKEN).optionally().reply(200, loadFixture("token").body);
  const countCreates = () => (body) => { creates.push(body.merchant_order_id); return true; };
  const load = (id) => inT(() => Shipment.findById(id).lean());
  const texts = async (id) => (await inT(() => ShipmentEvent.find({ shipment: id }).sort({ _id: 1 }).lean())).map((e) => e.text);
  const jobs = async (name) =>
    (await courierQueue.getJobs(["waiting", "delayed", "active", "completed", "prioritized"])).filter((j) => j.name === name);

  // A real uncertain booking: create_order answered 500, so the shipment waits for its webhook.
  // windowPassed moves its window into the past (the 30 minutes are over).
  const unconfirmed = async ({ windowPassed = false, orderOver = {} } = {}) => {
    const order = await inT(() => Order.create(matchingOrder(orderOver)));
    mockToken();
    nock(HOST).post(ORDERS, countCreates()).reply(500, { message: "Server Error" });
    const { shipment } = await inT(() => service.bookOne(order._id, { actor, provider: "pathao" }));
    expect(shipment.status).toBe("unknown_booking");
    if (windowPassed) {
      await inT(() => Shipment.updateOne({ _id: shipment._id }, { $set: { awaitingWebhookUntil: new Date(Date.now() - MIN) } }));
    }
    creates.length = 0;
    return { order, shipment: await load(shipment._id) };
  };

  // Review L6: Pathao is never checked by invoice; the timeline says it waits for Pathao's confirmation
  it("the unknown-booking event says Pathao is waited for, not checked", async () => {
    const { shipment } = await unconfirmed();
    const all = await texts(shipment._id);
    expect(all).toContain("Pathao did not answer while booking; waiting for Pathao to confirm it");
    expect(all.join(" ")).not.toMatch(/checking whether the parcel exists/);
  });

  describe("found it", () => {
    it("a consignment carrying this invoice books the shipment (200) and sets the order's courier", async () => {
      const { order, shipment } = await unconfirmed();
      const info = nock(HOST).get(INFO("DL0000000001")).reply(200, ORDER_INFO.body);
      const res = await resolve(shipment._id, { found: true, consignmentId: "DL0000000001" });
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ id: String(shipment._id), consignmentId: "DL0000000001", provider: "pathao" });
      expect(res.body.data.actions).toMatchObject({ canResolve: false, canCheck: false });
      expect(info.isDone()).toBe(true);
      expect(creates).toEqual([]);

      const after = await load(shipment._id);
      expect(after).toMatchObject({ consignmentId: "DL0000000001", trackingCode: "DL0000000001", awaitingWebhookUntil: null });
      expect(["booking", "unknown_booking"]).not.toContain(after.status);
      const fresh = await inT(() => Order.findById(order._id).lean());
      expect(fresh.courier).toMatchObject({ name: "pathao", consignmentId: "DL0000000001" });
      expect(await texts(shipment._id)).toEqual(expect.arrayContaining([
        "Booked with Pathao: consignment DL0000000001", "Found in Pathao by staff",
      ]));
    });

    // Review L2: "found it" holds the shipment while it asks Pathao, so a "book again" pressed
    // meanwhile sends nothing: the found parcel is the only one
    it("found it racing book again: one parcel, the found one; book again is 409 and sends nothing", async () => {
      const { shipment } = await unconfirmed({ windowPassed: true });
      nock(HOST).get(INFO("DL0000000001")).delay(300).reply(200, ORDER_INFO.body);
      const other = { ...FIXTURE.body, data: { ...FIXTURE.body.data, consignment_id: "DL0000000002" } };
      nock(HOST).post(ORDERS, countCreates()).reply(200, other);
      // .then starts the request now (supertest sends on then)
      const found = resolve(shipment._id, { found: true, consignmentId: "DL0000000001" }).then((r) => r);
      await new Promise((r) => setTimeout(r, 100));
      const again = await resolve(shipment._id, { found: false });
      const foundRes = await found;
      expect(foundRes.status).toBe(200);
      expect(again.status).toBe(409);
      expect(again.body.code).toBe("SHIPMENT_NOT_UNKNOWN");
      expect(creates).toEqual([]);
      expect(await load(shipment._id)).toMatchObject({ consignmentId: "DL0000000001" });
    });

    it("found it on a shipment another run holds (a live lease): 409 SHIPMENT_NOT_UNKNOWN, nothing written", async () => {
      const { shipment } = await unconfirmed({ windowPassed: true });
      await inT(() => Shipment.updateOne({ _id: shipment._id }, {
        $set: { "reconcile.leaseUntil": new Date(Date.now() + 5 * MIN) },
      }));
      const info = nock(HOST).get(INFO("DL0000000001")).reply(200, ORDER_INFO.body);
      const res = await resolve(shipment._id, { found: true, consignmentId: "DL0000000001" });
      expect(res.status).toBe(409);
      expect(res.body.code).toBe("SHIPMENT_NOT_UNKNOWN");
      expect(info.isDone()).toBe(false);
      expect(await load(shipment._id)).toMatchObject({ status: "unknown_booking", consignmentId: null });
    });

    it("a consignment of another merchant order id is 422 RESOLVE_MISMATCH and nothing changes", async () => {
      const { shipment } = await unconfirmed();
      const other = { ...ORDER_INFO.body, data: { ...ORDER_INFO.body.data, merchant_order_id: "ORD-OTHER-9" } };
      nock(HOST).get(INFO("DL0000000001")).reply(200, other);
      const res = await resolve(shipment._id, { found: true, consignmentId: "DL0000000001" });
      expect(res.status).toBe(422);
      expect(res.body).toMatchObject({
        code: "RESOLVE_MISMATCH",
        message: "That consignment belongs to merchant order id ORD-OTHER-9, not ORD-TEST-0001.",
      });
      expect(await load(shipment._id)).toMatchObject({ status: "unknown_booking", consignmentId: null });
    });

    it("a consignment Pathao does not know is 422 RESOLVE_MISMATCH", async () => {
      const { shipment } = await unconfirmed();
      nock(HOST).get(INFO("DL9999")).reply(404, { message: "Not found", type: "error", code: 404 });
      const res = await resolve(shipment._id, { found: true, consignmentId: "DL9999" });
      expect(res.status).toBe(422);
      expect(res.body).toMatchObject({ code: "RESOLVE_MISMATCH", message: "Pathao does not know this consignment." });
      expect((await load(shipment._id)).status).toBe("unknown_booking");
    });

    it("a consignment another shipment holds is 409 CONSIGNMENT_TAKEN, nothing written, no Pathao call", async () => {
      const { shipment } = await unconfirmed();
      await inT(() => Shipment.create({
        order: new mongoose.Types.ObjectId(), provider: "pathao", invoice: "ORD-ELSE", status: "booked", active: true,
        consignmentId: "DL0000000001", recipient: { name: "X", phone: "01712345678", address: "Somewhere 1" }, codAmount: 0,
      }));
      const info = nock(HOST).get(INFO("DL0000000001")).reply(200, ORDER_INFO.body);
      const res = await resolve(shipment._id, { found: true, consignmentId: "DL0000000001" });
      expect(res.status).toBe(409);
      expect(res.body.code).toBe("CONSIGNMENT_TAKEN");
      expect(info.isDone()).toBe(false);
      expect(await load(shipment._id)).toMatchObject({ status: "unknown_booking", consignmentId: null });
    });
  });

  describe("book again", () => {
    it("inside the 30-minute window: 409 RESOLVE_TOO_EARLY with retryAt, no Pathao request", async () => {
      const { shipment } = await unconfirmed();
      nock(HOST).post(ORDERS, countCreates()).reply(200, FIXTURE.body);
      const res = await resolve(shipment._id, { found: false });
      expect(res.status).toBe(409);
      expect(res.body.code).toBe("RESOLVE_TOO_EARLY");
      expect(res.body.data.retryAt).toBe(new Date(shipment.awaitingWebhookUntil).toISOString());
      expect(creates).toEqual([]);
      expect((await load(shipment._id)).status).toBe("unknown_booking");
    });

    it("after the window: one create_order with the stored invoice on the same document, 201", async () => {
      const { order, shipment } = await unconfirmed({ windowPassed: true });
      // The order's invoice was edited meanwhile: the stored one is what Pathao gets
      await inT(() => Order.updateOne({ _id: order._id }, { $set: { invoiceId: "ORD-EDITED" } }));
      nock(HOST).post(ORDERS, countCreates()).reply(200, FIXTURE.body);
      const res = await resolve(shipment._id, { found: false });
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({ id: String(shipment._id), consignmentId: "DL0000000001" });
      expect(creates).toEqual(["ORD-TEST-0001"]);
      const after = await load(shipment._id);
      expect(after).toMatchObject({ attempt: shipment.attempt, invoice: "ORD-TEST-0001", awaitingWebhookUntil: null });
      expect(await inT(() => Shipment.countDocuments({}))).toBe(1);
      expect(await texts(shipment._id)).toContain("Not in Pathao — booking again (staff)");
    });

    // Review L1: the flip itself re-checks the window, so a window reopened meanwhile (a second
    // uncertain answer) is never booked on a stale read
    it("a window reopened after the read: the flip refuses (RESOLVE_TOO_EARLY), nothing sent", async () => {
      const { shipment } = await unconfirmed({ windowPassed: true });
      const reopened = new Date(Date.now() + 20 * MIN);
      await inT(() => Shipment.updateOne({ _id: shipment._id }, { $set: { awaitingWebhookUntil: reopened } }));
      // resolveUnknown's read still sees the passed window
      const realFindById = Shipment.findById.bind(Shipment);
      jest.spyOn(Shipment, "findById").mockImplementationOnce(() => ({ lean: async () => shipment }))
        .mockImplementation((...args) => realFindById(...args));
      nock(HOST).post(ORDERS, countCreates()).reply(200, FIXTURE.body);
      const err = await inT(() => service.resolveUnknown(shipment._id, { found: false, actor })).catch((e) => e);
      expect(err.code).toBe("RESOLVE_TOO_EARLY");
      expect(err.data.retryAt).toBe(reopened.toISOString());
      expect(creates).toEqual([]);
      expect(await load(shipment._id)).toMatchObject({ status: "unknown_booking" });
    });

    it("two tabs press it at once: one create_order, one 409", async () => {
      const { shipment } = await unconfirmed({ windowPassed: true });
      nock(HOST).post(ORDERS, countCreates()).delay(200).reply(200, FIXTURE.body);
      nock(HOST).post(ORDERS, countCreates()).reply(200, FIXTURE.body);
      const results = await Promise.all([resolve(shipment._id, { found: false }), resolve(shipment._id, { found: false })]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      expect(results.find((r) => r.status === 409).body.code).toBe("SHIPMENT_NOT_UNKNOWN");
      expect(creates).toEqual(["ORD-TEST-0001"]);
    });

    it("a second uncertain answer: 202 and a new 30-minute window with its webhook wait", async () => {
      const { shipment } = await unconfirmed({ windowPassed: true });
      await testRedis().flushdb();
      nock(HOST).post(ORDERS, countCreates()).reply(500, { message: "Server Error" });
      const before = Date.now();
      const res = await resolve(shipment._id, { found: false });
      expect(res.status).toBe(202);
      expect(creates).toEqual(["ORD-TEST-0001"]);
      const after = await load(shipment._id);
      expect(after.status).toBe("unknown_booking");
      const until = new Date(after.awaitingWebhookUntil).getTime();
      expect(until).toBeGreaterThanOrEqual(before + 30 * MIN);
      expect(until).toBeLessThanOrEqual(Date.now() + 30 * MIN);
      expect(await jobs("await-webhook")).toHaveLength(1);
      expect(await jobs("reconcile")).toHaveLength(0);
    });

    it("a refused re-send fails the shipment and answers 422 like a retry", async () => {
      const { shipment } = await unconfirmed({ windowPassed: true });
      nock(HOST).post(ORDERS, countCreates()).reply(422, {
        message: "Please fix the given errors", type: "error", code: 422, errors: { recipient_address: ["bad"] },
      });
      const res = await resolve(shipment._id, { found: false });
      expect(res.status).toBe(422);
      expect(res.body.code).toBe("COURIER_VALIDATION_FAILED");
      expect((await load(shipment._id)).status).toBe("failed");
    });
  });

  it("a batch item moves out of checking once staff resolve its shipment", async () => {
    const { order, shipment } = await unconfirmed();
    const batch = await inT(() => CourierBatch.create({
      provider: "pathao", total: 1, chunks: 1, status: "completed",
      items: [{ order: order._id, invoice: shipment.invoice, shipment: shipment._id, chunk: 0, round: 0, status: "checking" }],
      counts: { booked: 0, failed: 0, skipped: 0, pending: 0, checking: 1 },
    }));
    await inT(() => Shipment.updateOne({ _id: shipment._id }, { $set: { batch: batch._id, source: "bulk" } }));
    nock(HOST).get(INFO("DL0000000001")).reply(200, ORDER_INFO.body);
    expect((await resolve(shipment._id, { found: true, consignmentId: "DL0000000001" })).status).toBe(200);
    const after = await inT(() => CourierBatch.findById(batch._id).lean());
    expect(after.items[0].status).toBe("booked");
    expect(after.counts).toMatchObject({ booked: 1, checking: 0 });
  });

  it("refuses: not unknown 409, Steadfast 422, courier-delivery:view only 403, bad bodies 400", async () => {
    const { shipment } = await unconfirmed();
    const viewer = await createUserIn(tenant, { grants: { "courier-delivery": ["view"] } });
    expect((await resolve(shipment._id, { found: false }, viewer)).status).toBe(403);

    expect((await resolve(shipment._id, { found: true })).status).toBe(400);
    expect((await resolve(shipment._id, { found: false, consignmentId: "DL0000000001" })).status).toBe(400);
    expect((await resolve(shipment._id, { found: true, consignmentId: "no spaces!" })).status).toBe(400);
    expect((await resolve(shipment._id, {})).status).toBe(400);

    await inT(() => Shipment.updateOne({ _id: shipment._id }, { $set: { status: "failed", active: false } }));
    const notUnknown = await resolve(shipment._id, { found: false });
    expect(notUnknown.status).toBe(409);
    expect(notUnknown.body.code).toBe("SHIPMENT_NOT_UNKNOWN");

    const sf = await inT(() => Shipment.create({
      order: new mongoose.Types.ObjectId(), provider: "steadfast", invoice: "SL-RESOLVE", status: "unknown_booking", active: true,
      recipient: { name: "X", phone: "01712345678", address: "Somewhere 1" }, codAmount: 0,
    }));
    const steadfast = await resolve(sf._id, { found: true, consignmentId: "1424107" });
    expect(steadfast.status).toBe(422);
    expect(steadfast.body.code).toBe("ACTION_NOT_SUPPORTED");
    expect(creates).toEqual([]);
  });

  // Review H2: Pathao booked the parcel but our write failed. The consignment id is kept, so the
  // booking is saved later and "book again" can never make a second parcel.
  describe("Pathao booked it but saving failed (FINALIZE_FAILED)", () => {
    const savedFailed = async ({ failures = Infinity } = {}) => {
      const order = await inT(() => Order.create(matchingOrder()));
      mockToken();
      nock(HOST).post(ORDERS, countCreates()).reply(200, FIXTURE.body);
      const real = Order.updateOne.bind(Order);
      let left = failures;
      const write = jest.spyOn(Order, "updateOne").mockImplementation((...args) => {
        if (left > 0) {
          left -= 1;
          return Promise.reject(new Error("boom"));
        }
        return real(...args);
      });
      const out = await inT(() => service.bookOne(order._id, { actor, provider: "pathao" }));
      write.mockRestore();
      return { order, out, shipment: await load(out.shipment._id) };
    };

    it("keeps the consignment id; book again is 409 CONSIGNMENT_KNOWN and sends nothing; the API shows it", async () => {
      const { out, shipment } = await savedFailed();
      expect(out.outcome).toBe("unknown");
      expect(shipment).toMatchObject({
        status: "unknown_booking",
        consignmentId: null,
        pendingBooking: { consignmentId: "DL0000000001" },
      });
      expect(shipment.error.code).toBe("FINALIZE_FAILED");
      expect(shipment.error.message).not.toMatch(/reconcil/i);
      expect(shipment.error.message).toMatch(/Pathao booked the parcel/);

      await inT(() => Shipment.updateOne({ _id: shipment._id }, { $set: { awaitingWebhookUntil: new Date(Date.now() - MIN) } }));
      creates.length = 0;
      nock(HOST).post(ORDERS, countCreates()).reply(200, FIXTURE.body);
      const res = await resolve(shipment._id, { found: false });
      expect(res.status).toBe(409);
      expect(res.body.code).toBe("CONSIGNMENT_KNOWN");
      expect(res.body.data).toEqual({ consignmentId: "DL0000000001" });
      expect(creates).toEqual([]);
      expect((await load(shipment._id)).status).toBe("unknown_booking");

      const read = await as().get(`/shipments/${shipment._id}`);
      expect(read.status).toBe(200);
      expect(read.body.data.pendingConsignmentId).toBe("DL0000000001");
    });

    it("a write that failed once is saved by the follow-up: booked, one create_order", async () => {
      const { order, shipment } = await savedFailed({ failures: 1 });
      expect(shipment).toMatchObject({ consignmentId: "DL0000000001", awaitingWebhookUntil: null });
      expect(shipment.pendingBooking ?? null).toBeNull();
      expect(["booking", "unknown_booking"]).not.toContain(shipment.status);
      expect(creates).toEqual(["ORD-TEST-0001"]);
      const fresh = await inT(() => Order.findById(order._id).lean());
      expect(fresh.courier).toMatchObject({ name: "pathao", consignmentId: "DL0000000001" });
    });

    it("the webhook wait's end saves it instead of asking staff", async () => {
      const { shipment } = await savedFailed();
      const later = new Date(new Date(shipment.awaitingWebhookUntil).getTime() + MIN);
      const out = await inT(() => service.expireAwaitWebhook(shipment._id, { now: () => later }));
      expect(out.result).toBe("adopted");
      const after = await load(shipment._id);
      expect(after).toMatchObject({ consignmentId: "DL0000000001", trackingCode: "DL0000000001" });
      expect(["booking", "unknown_booking"]).not.toContain(after.status);
      expect(creates).toEqual(["ORD-TEST-0001"]);
    });
  });
});
