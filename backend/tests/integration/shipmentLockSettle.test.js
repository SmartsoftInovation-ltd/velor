// The shared booking steps (Sprint 4 Rulings: one booking path): lockNew, lockRetry,
// prepareRetry and settleResult, the bulk lease and the batch-aware provider ctx. bookOne and
// retry are built from these, and the bulk worker calls them directly.
const nock = require("nock");
const mongoose = require("mongoose");
const { useIntegrationApp } = require("../setup/integration");
const { tenantFactory } = require("../factories");
const { runForTenant } = require("../../src/tenancy/context");
const settings = require("../../src/settings/settings.service");
const { TEST_BASE_URL, TEST_KEYS, loadFixture } = require("../fixtures/steadfast");
const { eventually } = require("../helpers/wait");
const Order = require("../../src/models/order.model");
const Shipment = require("../../src/models/shipment.model");
const ShipmentEvent = require("../../src/models/shipmentEvent.model");
const CourierApiLog = require("../../src/models/courierApiLog.model");
const CourierIntegrationState = require("../../src/models/courierIntegrationState.model");
const service = require("../../src/service/couriers/shipment.service");
const { getProvider } = require("../../src/service/couriers/providers");

const ORIGIN = new URL(TEST_BASE_URL).origin;
const INVOICE = "SL-1A2B3C4D";
const reply = (name) => {
  const f = loadFixture(name);
  return [f.httpStatus, f.body];
};

const fixtureOrder = (over = {}) => ({
  items: [{ name: "T-Shirt", quantity: 2, size: "L" }],
  totalAmount: 1000,
  finalAmount: 1060,
  paymentMethod: "cod",
  orderStatus: "Confirmed",
  invoiceId: INVOICE,
  shippingInfo: {
    fullName: "Rahim Uddin",
    phone: "+880 1712-345678",
    address: "House 12, Road 5, Dhanmondi, Dhaka-1209",
    note: "Call before delivery",
  },
  ...over,
});

const bookedResult = {
  outcome: "booked",
  consignmentId: "1424107",
  trackingCode: "15BAEB8A",
  trackingLink: "https://steadfast.com.bd/tl/a1b2c3d4",
  providerStatus: "in_review",
  serviceAlert: null,
};

const ENV_KEYS = ["COURIER_HTTP_READ_TIMEOUT_MS", "COURIER_HTTP_WRITE_TIMEOUT_MS", "COURIER_HTTP_BULK_TIMEOUT_MS"];

describe("shipment.service shared lock, lease and settle steps", () => {
  useIntegrationApp();
  let T;
  let order;
  const B = new mongoose.Types.ObjectId();
  const inT = (fn) => runForTenant(T._id, fn);
  const spies = [];
  const spy = (obj, name) => {
    const s = jest.spyOn(obj, name);
    spies.push(s);
    return s;
  };
  const savedEnv = {};
  const NOW = new Date("2026-12-24T10:00:00.000Z");
  const now = () => NOW;

  const prepare = (id = order._id) => inT(() => service.prepareBooking(id));
  const lockFresh = async (opts = {}) => inT(async () => service.lockNew(await service.prepareBooking(order._id), opts));
  const load = (id) => inT(() => Shipment.findById(id).lean());
  const failedShipment = async () => {
    const { shipment, lease } = await lockFresh();
    await inT(() => service.releaseLease(shipment._id, lease));
    return inT(() => service.markFailed(shipment, { code: "COURIER_VALIDATION_FAILED", message: "bad phone" }));
  };

  beforeAll(() => {
    nock.disableNetConnect();
    nock.enableNetConnect(/127\.0\.0\.1|localhost/);
    ENV_KEYS.forEach((k) => { savedEnv[k] = process.env[k]; delete process.env[k]; });
  });
  afterAll(() => {
    nock.enableNetConnect();
    ENV_KEYS.forEach((k) => {
      if (savedEnv[k] === undefined) delete process.env[k];
      else process.env[k] = savedEnv[k];
    });
  });

  beforeEach(async () => {
    T = await tenantFactory.create({ slug: "couriershop" });
    await settings.updateSection(T._id, "steadfast", {
      enabled: true, baseUrl: TEST_BASE_URL, apiKey: TEST_KEYS.apiKey, secretKey: TEST_KEYS.secretKey, courierV2: true,
    });
    settings.clearSettingsCache();
    await Promise.all([Shipment.init(), ShipmentEvent.init(), CourierIntegrationState.init()]);
    order = await inT(() => Order.create(fixtureOrder()));
  });
  afterEach(() => {
    nock.cleanAll();
    spies.forEach((s) => s.mockRestore());
    spies.length = 0;
    delete process.env.COURIER_HTTP_BULK_TIMEOUT_MS;
  });

  it("leaseMs: single is 2 reads + the write timeout + 60 s; bulk uses the bulk timeout", () => {
    expect(service.leaseMs()).toBe(2 * 15000 + 30000 + 60000);
    expect(service.leaseMs("single")).toBe(service.leaseMs());
    expect(service.leaseMs("bulk")).toBe(2 * 15000 + 60000 + 60000);
    process.env.COURIER_HTTP_BULK_TIMEOUT_MS = "90000";
    expect(service.leaseMs("bulk")).toBe(2 * 15000 + 90000 + 60000);
  });

  it("exports the settleable statuses (F2)", () => {
    expect(service.SETTLEABLE).toEqual(["booking", "unknown_booking"]);
  });

  it("1. lockNew for bulk: a booking Shipment with source, batch and a bulk lease that is also nextAt", async () => {
    process.env.COURIER_HTTP_BULK_TIMEOUT_MS = "60000";
    const p = await prepare();
    const { shipment, lease } = await inT(() => service.lockNew(p, { source: "bulk", batch: B, leaseKind: "bulk", now }));
    expect(lease.getTime()).toBe(NOW.getTime() + 2 * 15000 + 60000 + 60000);

    const s = await load(shipment._id);
    expect(s).toMatchObject({ status: "booking", source: "bulk", active: true, invoice: INVOICE, attempt: 1 });
    expect(String(s.batch)).toBe(String(B));
    expect(s.reconcile.leaseUntil.getTime()).toBe(lease.getTime());
    expect(s.reconcile.nextAt.getTime()).toBe(s.reconcile.leaseUntil.getTime());

    const evs = await inT(() => ShipmentEvent.find({ shipment: s._id }).lean());
    expect(evs).toHaveLength(1);
    expect(evs[0]).toMatchObject({ dedupeKey: "booking:requested:0", source: "bulk", status: "booking" });
  });

  it("2. a second lockNew for the same order (two prepared bookings racing) is 409 SHIPMENT_EXISTS naming the first; one Shipment stays", async () => {
    const p1 = await prepare();
    const p2 = await prepare();
    const first = await inT(() => service.lockNew(p1));
    const err = await inT(() => service.lockNew(p2)).catch((e) => e);
    expect(err).toMatchObject({ statusCode: 409, code: "SHIPMENT_EXISTS" });
    expect(err.data.shipmentId).toBe(String(first.shipment._id));
    expect(await inT(() => Shipment.countDocuments({}))).toBe(1);
  });

  it("3. lockRetry flips failed to booking on the same doc and invoice, resets tries, one retry note, stamps the batch (F1)", async () => {
    const failed = await failedShipment();
    await inT(() => Shipment.updateOne({ _id: failed._id }, { $set: { "reconcile.tries": 3 } }));
    const stale = await load(failed._id);

    const { p, input, mapped } = await inT(() => service.prepareRetry(stale));
    const { shipment: flipped, lease } = await inT(() => service.lockRetry(
      stale, { input, mapped, codOriginal: p.codOriginal }, { source: "bulk", batch: B, leaseKind: "bulk", now },
    ));
    expect(String(flipped._id)).toBe(String(failed._id));
    expect(flipped).toMatchObject({ status: "booking", active: true, invoice: INVOICE, error: null });
    expect(flipped.reconcile.tries).toBe(0);
    expect(flipped.reconcile.leaseUntil.getTime()).toBe(lease.getTime());
    expect(flipped.reconcile.nextAt.getTime()).toBe(lease.getTime());
    expect(String(flipped.batch)).toBe(String(B));

    const notes = await inT(() => ShipmentEvent.find({ shipment: failed._id, dedupeKey: /^retry:/ }).lean());
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ type: "note", text: "Booking retried", source: "bulk" });

    const again = await inT(() => service.lockRetry(stale, { input, mapped, codOriginal: p.codOriginal })).catch((e) => e);
    expect(again).toMatchObject({ statusCode: 409, code: "SHIPMENT_EXISTS" });
    expect(await inT(() => Shipment.countDocuments({}))).toBe(1);
  });

  it("3b. lockRetry without a batch leaves the stored batch alone (a single retry of a bulk shipment)", async () => {
    const failed = await failedShipment();
    await inT(() => Shipment.updateOne({ _id: failed._id }, { $set: { batch: B } }));
    const stale = await load(failed._id);
    const { p, input, mapped } = await inT(() => service.prepareRetry(stale));
    const { shipment } = await inT(() => service.lockRetry(stale, { input, mapped, codOriginal: p.codOriginal }));
    expect(String(shipment.batch)).toBe(String(B));
  });

  it("prepareRetry: the stored invoice wins over an edited order invoice; an order with a live shipment is 409 (F6)", async () => {
    const failed = await failedShipment();
    await inT(() => Order.updateOne({ _id: order._id }, { $set: { invoiceId: "SL-EDITED00" } }));
    const { p, input, mapped } = await inT(() => service.prepareRetry(failed));
    expect(p.eligible).toBe(true);
    expect(input.invoice).toBe(INVOICE);
    expect(mapped.ok).toBe(true);
    expect(mapped.payload.invoice).toBe(INVOICE);

    // Another booking took the order meanwhile
    const { _id, createdAt, updatedAt, error, ...copy } = failed;
    await inT(() => Shipment.create({ ...copy, invoice: "SL-OTHER", attempt: 2, status: "booked", active: true }));
    await expect(inT(() => service.prepareRetry(failed))).rejects.toMatchObject({ statusCode: 409, code: "SHIPMENT_EXISTS" });
  });

  it("F5: an event write failing inside lockNew releases the lease and rethrows; the shipment keeps booking and nextAt", async () => {
    const p = await prepare();
    spy(ShipmentEvent, "create").mockRejectedValueOnce(new Error("boom"));
    await expect(inT(() => service.lockNew(p, { now }))).rejects.toThrow("boom");
    const [s] = await inT(() => Shipment.find({}).lean());
    expect(s.status).toBe("booking");
    expect(s.reconcile.leaseUntil).toBeNull();
    expect(s.reconcile.nextAt.getTime()).toBe(NOW.getTime() + service.leaseMs());
  });

  it("F5: an event write failing inside lockRetry releases the lease and rethrows", async () => {
    const failed = await failedShipment();
    const { p, input, mapped } = await inT(() => service.prepareRetry(failed));
    spy(ShipmentEvent, "create").mockRejectedValueOnce(new Error("boom"));
    await expect(inT(() => service.lockRetry(failed, { input, mapped, codOriginal: p.codOriginal }, { now })))
      .rejects.toThrow("boom");
    const s = await load(failed._id);
    expect(s.status).toBe("booking");
    expect(s.reconcile.leaseUntil).toBeNull();
    expect(s.reconcile.nextAt.getTime()).toBe(NOW.getTime() + service.leaseMs());
  });

  it("4. settleResult: booked sets the tracking id and health ok; rejected fails without throwing; unknown is unknown_booking", async () => {
    const { shipment } = await lockFresh();
    const booked = await inT(() => service.settleResult(shipment, bookedResult));
    expect(booked.outcome).toBe("booked");
    expect(booked.shipment.status).toBe("booked");
    const o = await inT(() => Order.findById(order._id).lean());
    expect(o.courier.trackingId).toBe("15BAEB8A");
    const st = await inT(() => CourierIntegrationState.findOne({ provider: "steadfast" }).lean());
    expect(st.authStatus).toBe("ok");

    const o2 = await inT(() => Order.create(fixtureOrder({ invoiceId: "SL-22222222" })));
    const l2 = await inT(async () => service.lockNew(await service.prepareBooking(o2._id)));
    const error = { code: "COURIER_VALIDATION_FAILED", message: "bad phone", fields: { recipient_phone: "bad" } };
    const rejected = await inT(() => service.settleResult(l2.shipment, { outcome: "rejected", error }));
    expect(rejected).toMatchObject({ outcome: "failed", error });
    expect((await load(l2.shipment._id)).status).toBe("failed");

    const o3 = await inT(() => Order.create(fixtureOrder({ invoiceId: "SL-33333333" })));
    const l3 = await inT(async () => service.lockNew(await service.prepareBooking(o3._id)));
    const unknownError = { code: "COURIER_UNAVAILABLE", message: "timeout" };
    const unknown = await inT(() => service.settleResult(l3.shipment, { outcome: "unknown", error: unknownError }));
    expect(unknown).toMatchObject({ outcome: "unknown", error: unknownError });
    expect((await load(l3.shipment._id)).status).toBe("unknown_booking");
  });

  it("5. settleResult booked with a failing order write is unknown FINALIZE_FAILED (BUG-073)", async () => {
    const { shipment } = await lockFresh();
    spy(Order, "updateOne").mockRejectedValueOnce(new Error("boom"));
    const out = await inT(() => service.settleResult(shipment, bookedResult));
    expect(out.outcome).toBe("unknown");
    expect(out.error.code).toBe("FINALIZE_FAILED");
    const s = await load(shipment._id);
    expect(s).toMatchObject({ status: "unknown_booking", consignmentId: null });
    expect(s.error.code).toBe("FINALIZE_FAILED");
  });

  it("6. a live lockNew lease keeps reconcile out with no HTTP; after releaseLease it claims", async () => {
    const { shipment, lease } = await lockFresh();
    const status = nock(ORIGIN).get(`/api/v1/status_by_invoice/${INVOICE}`).once().reply(...reply("status_by_invoice"));
    const trackings = nock(ORIGIN).get(`/api/v1/trackings_by_invoice/${INVOICE}`).once().reply(...reply("trackings"));

    const held = await inT(() => service.reconcile(shipment._id));
    expect(held).toMatchObject({ result: "skipped", leased: true });
    expect(status.isDone() || trackings.isDone()).toBe(false);

    await inT(() => service.releaseLease(shipment._id, lease));
    const claimed = await inT(() => service.reconcile(shipment._id));
    expect(claimed.result).toBe("adopted");
    expect(status.isDone() && trackings.isDone()).toBe(true);
    expect((await load(shipment._id)).reconcile.tries).toBe(1);
  });

  it("7. providerCtx with a batch id logs the call with that batch and no shipment", async () => {
    const { ctx } = await inT(() => service.loadContext());
    nock(ORIGIN).get("/api/v1/get_balance").reply(...reply("balance"));
    await inT(() => getProvider("steadfast").getBalance(service.providerCtx(ctx, null, { batchId: B })));
    const row = await eventually(async () => {
      const r = await inT(() => CourierApiLog.findOne({ operation: "get_balance" }).lean());
      if (!r) throw new Error("no log row yet");
      return r;
    });
    expect(String(row.batch)).toBe(String(B));
    expect(row.shipment).toBeNull();
  });
});
