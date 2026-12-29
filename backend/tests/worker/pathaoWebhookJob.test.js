// Pathao Sprint 4: what the worker does with each stored Pathao event (PTH-007): rank guard, booking
// finish, money, returns, invoice, store cache and deferral.
const { useWorkerEnv } = require("../helpers/workerEnv");
const { tenantFactory } = require("../factories");
const { runForTenant } = require("../../src/tenancy/context");
const settings = require("../../src/settings/settings.service");
require("../../src/models/user.model");
const Order = require("../../src/models/order.model");
const Shipment = require("../../src/models/shipment.model");
const ShipmentEvent = require("../../src/models/shipmentEvent.model");
const CourierWebhookEvent = require("../../src/models/courierWebhookEvent.model");
const CourierIntegrationState = require("../../src/models/courierIntegrationState.model");
const cacheUtil = require("../../src/utils/cache.util");
const { processWebhookEvent } = require("../../src/service/couriers/courierWebhook.service");
const { MAX_DEFERRALS, DEFER_MS } = require("../../src/service/couriers/pathaoWebhook.service");
const { pathaoProvider } = require("../../src/service/couriers/providers/pathao/pathaoProvider");
const { courierQueue } = require("../../src/queues/courier.queue");
const { TEST_BASE_URL, TEST_KEYS } = require("../fixtures/steadfast");
const { TEST_CREDS, webhookFixture } = require("../fixtures/pathao");
const { useLogScan } = require("../helpers/pathaoLogScan");

useLogScan();

const CID = "DL0000000001";
const INVOICE = "ORD-TEST-0001";
const at = (hour) => `2026-01-01T${String(hour).padStart(2, "0")}:00:00+00:00`;
let seq = 0;

describe("courier worker: Pathao webhook events", () => {
  useWorkerEnv();
  let A;
  let B;
  const inA = (fn) => runForTenant(A._id, fn);
  const load = (id) => inA(() => Shipment.findById(id).lean());
  const loadOrder = (id) => inA(() => Order.findById(id).lean());
  const loadEvent = (id) => inA(() => CourierWebhookEvent.findById(id).lean());
  const timeline = (id, type) => inA(() => ShipmentEvent.find({ shipment: id, ...(type ? { type } : {}) }).sort({ _id: 1 }).lean());

  const autoStatus = (on) =>
    settings.updateSection(A._id, "steadfast", {
      enabled: true, baseUrl: TEST_BASE_URL, apiKey: TEST_KEYS.apiKey, secretKey: TEST_KEYS.secretKey,
      courierV2: true, autoUpdateOrderStatus: on,
    }, { allowReadOnly: true });

  beforeEach(async () => {
    A = await tenantFactory.create({ slug: "shop-a" });
    B = await tenantFactory.create({ slug: "shop-b" });
    await autoStatus(true);
    await settings.updateSection(A._id, "pathao", {
      enabled: true, environment: "sandbox", storeId: "130820", ...TEST_CREDS, webhookV2: true,
    }, { allowReadOnly: true });
    settings.clearSettingsCache();
    await Promise.all([Shipment.init(), ShipmentEvent.init(), CourierWebhookEvent.init(), CourierIntegrationState.init()]);
  });
  afterEach(() => {
    jest.restoreAllMocks();
    for (const m of ["log", "warn", "error"]) jest.spyOn(console, m).mockImplementation(() => {});
  });
  afterAll(async () => {
    await courierQueue.close();
  });

  const make = async (over = {}, tenant = A) => {
    const order = await runForTenant(tenant._id, () => Order.create({
      items: [{ name: "Test item", quantity: 1 }],
      totalAmount: 1250, finalAmount: 1250, paymentMethod: "cod", orderStatus: "Confirmed",
      invoiceId: `${over.invoice ?? INVOICE}-O${(seq += 1)}`,
      shippingInfo: { fullName: "Test Recipient", phone: "01712345678", address: "House 1, Road 2, Dhanmondi, Dhaka" },
    }));
    const doc = await runForTenant(tenant._id, () => Shipment.create({
      order: order._id, provider: "pathao", invoice: INVOICE, status: "booked", active: true, storeId: "130820",
      consignmentId: CID, trackingCode: CID, providerStatus: "Pending", bookedAt: new Date("2026-01-01T00:00:00Z"),
      recipient: { name: "Test Recipient", phone: "01712345678", address: "House 1, Road 2, Dhanmondi, Dhaka" },
      codAmount: 1250, ...over,
    }));
    return doc.toObject();
  };
  const open = (over = {}) => make({
    status: "unknown_booking", consignmentId: null, trackingCode: null, providerStatus: null, bookedAt: null,
    awaitingWebhookUntil: new Date(Date.now() + 30 * 60000), ...over,
  });

  const store = async (event, over = {}, rest = {}) => {
    seq += 1;
    const doc = await inA(() => CourierWebhookEvent.create({
      provider: "pathao", receivedAt: new Date(), authOk: true, signatureOk: true, dedupeKey: `pathao:test-${seq}`,
      headers: {}, body: { ...webhookFixture(event).body, ...over }, ...rest,
    }));
    return doc.toObject();
  };
  const run = (event) => inA(() => processWebhookEvent(event._id));
  const send = async (event, over, rest) => run(await store(event, over, rest));

  describe("status and rank", () => {
    it("moves the shipment and the order, stores COD and the event time, and writes one timeline row", async () => {
      const s = await make();
      const e = await store("order.delivered", { collected_amount: 1250, timestamp: at(12) });
      expect(await run(e)).toEqual({ result: "applied", shipmentId: String(s._id) });

      const doc = await load(s._id);
      expect(doc).toMatchObject({ status: "delivered", active: true, statusRank: 50, providerStatus: "order.delivered", codCollected: 1250 });
      expect(doc.sync.providerUpdatedAt).toEqual(new Date(at(12)));
      expect(doc.sync.finalAt).toBeInstanceOf(Date);
      const order = await loadOrder(s.order);
      expect(order.orderStatus).toBe("Delivered");
      expect(order.courier.status).toBe("delivered");
      const rows = await timeline(s._id, "status");
      expect(rows.map((r) => r.text)).toEqual(["Pathao: Delivered (collected 1250)"]);
      expect((await loadEvent(e._id)).processedAt).toBeInstanceOf(Date);
    });

    it("leaves the order status alone while the store has automatic status off", async () => {
      await autoStatus(false);
      settings.clearSettingsCache();
      const s = await make();
      await send("order.delivered");
      expect((await loadOrder(s.order)).orderStatus).toBe("Confirmed");
    });

    it("ends the same whatever order the events arrive in", async () => {
      const flow = [["order.created", 1], ["order.picked", 2], ["order.in-transit", 3], ["order.delivery-failed", 4], ["order.delivered", 5]];
      for (const sequence of [flow, [...flow].reverse(), [flow[3], flow[0], flow[4], flow[2], flow[1]]]) {
        const s = await make();
        for (const [name, hour] of sequence) await send(name, { timestamp: at(hour) });
        expect(await load(s._id)).toMatchObject({ status: "delivered", statusRank: 50, providerStatus: "order.delivered" });
        await inA(() => Promise.all([Shipment.deleteMany({}), ShipmentEvent.deleteMany({})]));
      }
    });

    it("an older event of the same rank is stale; a newer one applies", async () => {
      const s = await make();
      await send("order.on-hold", { timestamp: at(10) });
      expect((await send("order.delivery-failed", { timestamp: at(9) })).result).toBe("stale");
      expect((await load(s._id)).providerStatus).toBe("order.on-hold");
      expect((await send("order.delivery-failed", { timestamp: at(11) })).result).toBe("applied");
      expect((await load(s._id)).flags.deliveryFailed).toBe(true);
    });

    it("a shipment saved without a rank is not moved back by order.created", async () => {
      const s = await make({ status: "in_transit", statusRank: null });
      expect((await send("order.created")).result).toBe("stale");
      expect((await load(s._id)).status).toBe("in_transit");
    });

    it("two events at once leave the higher rank", async () => {
      const s = await make();
      const events = [await store("order.in-transit", { timestamp: at(3) }), await store("order.delivered", { timestamp: at(5) })];
      await Promise.all(events.map(run));
      expect(await load(s._id)).toMatchObject({ status: "delivered", statusRank: 50 });
    });

    it("a failed shipment is not moved", async () => {
      const s = await make({ status: "failed", active: false });
      expect((await send("order.delivered")).result).toBe("ignored");
      expect((await load(s._id)).status).toBe("failed");
    });

    it("processing the same event twice changes nothing", async () => {
      const s = await make();
      const e = await store("order.picked");
      await run(e);
      await run(e);
      expect(await timeline(s._id, "status")).toHaveLength(1);
    });
  });

  describe("money", () => {
    it("an older fee never replaces a newer one", async () => {
      const s = await make();
      await send("order.in-transit", { delivery_fee: 95, timestamp: at(5) });
      await send("order.created", { delivery_fee: 80, timestamp: at(1) });
      expect((await load(s._id)).deliveryCharge).toBe(95);
    });

    it("order.paid stores the payment invoice once and keeps the status", async () => {
      const s = await make({ status: "delivered", statusRank: 50 });
      expect((await send("order.paid", { timestamp: at(8) })).result).toBe("applied");
      expect((await send("order.paid", { timestamp: at(9) })).result).toBe("duplicate");
      const doc = await load(s._id);
      expect(doc.status).toBe("delivered");
      expect(doc.payment).toEqual({ invoiceId: "INV-TEST-0001", paidAt: new Date(at(8)) });
    });

    it("collected_amount on a return event is not stored as COD", async () => {
      const s = await make();
      await send("order.returned", { collected_amount: 60 });
      expect((await load(s._id)).codCollected).toBeNull();
    });
  });

  describe("returns", () => {
    it("walks a return to received while the status stays cancelled", async () => {
      const s = await make();
      await send("order.returned", { timestamp: at(1) });
      expect(await load(s._id)).toMatchObject({ status: "cancelled", active: false, flags: { awaitsReturn: true }, returnProgress: { stage: "processing" } });
      await send("order.return-id-created", { timestamp: at(2) });
      expect((await load(s._id)).returnProgress).toMatchObject({ returnConsignmentId: "RL0000000001", returnType: "return" });
      await send("order.return-in-transit", { timestamp: at(3) });
      await send("order.returned-to-merchant", { timestamp: at(4) });
      const doc = await load(s._id);
      expect(doc).toMatchObject({ status: "cancelled", statusRank: 80, returnProgress: { stage: "received", returnConsignmentId: "RL0000000001" } });
      expect(await timeline(s._id, "return_progress")).toHaveLength(3);
    });

    it("a partial delivery stays partially delivered through its return", async () => {
      const s = await make();
      await send("order.partial-delivery", { timestamp: at(1) });
      await send("order.returned-to-merchant", { timestamp: at(2) });
      expect(await load(s._id)).toMatchObject({ status: "partially_delivered", returnProgress: { stage: "received" } });
    });
  });

  describe("finishing an open booking", () => {
    it("order.created books an unknown booking and ends its wait", async () => {
      const s = await open();
      expect((await send("order.created")).result).toBe("applied");
      const doc = await load(s._id);
      expect(doc).toMatchObject({ status: "booked", consignmentId: CID, trackingCode: CID, deliveryCharge: 80, awaitingWebhookUntil: null });
      expect((await loadOrder(s.order)).courier).toMatchObject({ name: "pathao", consignmentId: CID });
      expect(await inA(() => Shipment.countDocuments({}))).toBe(1);
    });

    it("a first word of order.delivered books it as delivered and moves the order too", async () => {
      const s = await open();
      await send("order.delivered", { collected_amount: 1250 });
      expect(await load(s._id)).toMatchObject({ status: "delivered", consignmentId: CID, codCollected: 1250, statusRank: 50 });
      expect((await loadOrder(s.order)).orderStatus).toBe("Delivered");
    });

    it("another Pathao store's event with our invoice does not book it", async () => {
      const s = await open();
      expect((await send("order.created", { store_id: 999 })).result).toBe("ignored");
      expect((await load(s._id)).status).toBe("unknown_booking");
    });

    it("an event without a shipment creates nothing", async () => {
      expect(await send("order.created")).toEqual({ result: "ignored", shipmentId: null });
      expect(await inA(() => Shipment.countDocuments({}))).toBe(0);
    });

    it("never touches another tenant's shipment", async () => {
      const theirs = await make({}, B);
      expect((await send("order.delivered")).result).toBe("ignored");
      expect((await runForTenant(B._id, () => Shipment.findById(theirs._id).lean())).status).toBe("booked");
    });

    it("a kept answer with another consignment wins and staff get a note", async () => {
      const s = await open({ pendingBooking: { consignmentId: "DL-KEPT", trackingCode: "DL-KEPT", at: new Date() } });
      expect((await send("order.created")).result).toBe("ignored");
      expect((await load(s._id)).consignmentId).toBeNull();
      expect((await timeline(s._id, "note"))[0].text).toContain("DL-KEPT");
    });

    it("a second consignment for a booked invoice raises one alert and changes no booking", async () => {
      const s = await make({ consignmentId: "DL-FIRST" });
      await send("order.created");
      await send("order.picked");
      const doc = await load(s._id);
      expect(doc).toMatchObject({ status: "booked", consignmentId: "DL-FIRST", serviceAlert: { code: "PATHAO_EXTRA_CONSIGNMENT" } });
      expect(await timeline(s._id, "service_alert")).toHaveLength(1);
    });
  });

  describe("a booking still in flight", () => {
    const leased = () => open({ status: "booking", reconcile: { leaseUntil: new Date(Date.now() + 60000) } });

    it("puts the event back for a minute and leaves the shipment to its own run", async () => {
      const add = jest.spyOn(courierQueue, "add").mockResolvedValue({ id: "job" });
      const s = await leased();
      const e = await store("order.created");
      expect((await run(e)).result).toBe("deferred");
      expect((await load(s._id)).status).toBe("booking");
      expect(await loadEvent(e._id)).toMatchObject({ deferrals: 1, processedAt: null });
      expect(add.mock.calls[0][2]).toMatchObject({ jobId: `webhook-${e._id}-d1`, delay: DEFER_MS });
    });

    it("gives up with an error after the last deferral", async () => {
      const add = jest.spyOn(courierQueue, "add").mockResolvedValue({ id: "job" });
      await leased();
      const e = await store("order.created", {}, { deferrals: MAX_DEFERRALS });
      expect((await run(e)).result).toBe("error");
      expect(add).not.toHaveBeenCalled();
      const state = await inA(() => CourierIntegrationState.findOne({ provider: "pathao" }).lean());
      expect(state.lastWebhookError.code).toBe("WEBHOOK_DEFERRED_TOO_LONG");
    });
  });

  it("a failure is recorded with fixed text, the retry applies the event and clears the error", async () => {
    const s = await make();
    const e = await store("order.delivered");
    jest.spyOn(Shipment, "findOne").mockImplementationOnce(() => { throw new Error("mongodb://secret@host"); });
    await expect(run(e)).rejects.toThrow("Webhook processing failed");
    expect(await loadEvent(e._id)).toMatchObject({ result: "error", error: "Processing failed", processedAt: null });
    const state = () => inA(() => CourierIntegrationState.findOne({ provider: "pathao" }).lean());
    expect((await state()).lastWebhookError.code).toBe("WEBHOOK_PROCESSING_FAILED");

    expect((await run(e)).result).toBe("applied");
    expect((await load(s._id)).status).toBe("delivered");
    expect((await state()).lastWebhookError).toBeNull();
  });

  it("a store event clears that account's cached store list", async () => {
    const { getCourierContext } = require("../../src/integrations/config");
    const account = await inA(async () => pathaoProvider.accountKey(await getCourierContext("pathao")));
    const del = jest.spyOn(cacheUtil, "deleteCache");
    expect((await send("store.updated")).result).toBe("applied");
    expect(del).toHaveBeenCalledWith(`courier:pathao:stores:${account}`);
  });

  it("an event stored without a proven secret is never applied", async () => {
    const s = await make();
    expect((await send("order.delivered", {}, { authOk: false })).result).toBe("ignored");
    expect((await load(s._id)).status).toBe("booked");
  });
});
