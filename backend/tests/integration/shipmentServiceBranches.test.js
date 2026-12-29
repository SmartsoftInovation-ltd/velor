// Direct calls to shipment.service helpers with their defaults and sparse inputs, so the
// fallback branches of the money and idempotency code are exercised. The provider is stubbed:
// these tests are about how the service settles an outcome, not about HTTP.
const { useIntegrationApp } = require("../setup/integration");
const { tenantFactory } = require("../factories");
const { runForTenant } = require("../../src/tenancy/context");
const settings = require("../../src/settings/settings.service");
const { TEST_BASE_URL, TEST_KEYS } = require("../fixtures/steadfast");
const Order = require("../../src/models/order.model");
const Shipment = require("../../src/models/shipment.model");
const ShipmentEvent = require("../../src/models/shipmentEvent.model");
const CourierIntegrationState = require("../../src/models/courierIntegrationState.model");
const service = require("../../src/service/couriers/shipment.service");
const { getProvider } = require("../../src/service/couriers/providers");

const fixtureOrder = (over = {}) => ({
  items: [{ name: "T-Shirt", quantity: 2, size: "L" }],
  totalAmount: 1000,
  finalAmount: 1060,
  paymentMethod: "cod",
  orderStatus: "Confirmed",
  invoiceId: "SL-1A2B3C4D",
  shippingInfo: {
    fullName: "Rahim Uddin",
    phone: "+880 1712-345678",
    address: "House 12, Road 5, Dhanmondi, Dhaka-1209",
    note: "Call before delivery",
  },
  ...over,
});

describe("shipment.service defaults and sparse inputs", () => {
  useIntegrationApp();
  let A;
  let provider;
  const inA = (fn) => runForTenant(A._id, fn);
  const spies = [];
  const stubBook = (impl) => {
    const s = jest.spyOn(provider, "book").mockImplementation(impl);
    spies.push(s);
    return s;
  };
  let seq = 0;
  const newOrder = (over) => inA(() => Order.create(fixtureOrder({ invoiceId: `SL-${++seq}`, ...over })));

  // A shipment waiting on its result: the provider answers "unknown" once, then it is put back to booking
  const settleable = async (status = "unknown_booking") => {
    const order = await newOrder();
    stubBook(async () => ({ outcome: "unknown", error: { code: "COURIER_UNAVAILABLE", message: "x" } }));
    const { shipment } = await inA(() => service.bookOne(order._id));
    spies.pop().mockRestore();
    expect(shipment.status).toBe("unknown_booking");
    if (status !== "unknown_booking") await inA(() => Shipment.updateOne({ _id: shipment._id }, { $set: { status } }));
    return { order, shipment: await inA(() => Shipment.findById(shipment._id).lean()) };
  };

  beforeEach(async () => {
    A = await tenantFactory.create({ slug: "shop-a" });
    provider = getProvider("steadfast");
    await settings.updateSection(A._id, "steadfast", {
      enabled: true, baseUrl: TEST_BASE_URL, apiKey: TEST_KEYS.apiKey, secretKey: TEST_KEYS.secretKey, courierV2: true,
    });
    settings.clearSettingsCache();
    await Promise.all([Shipment.init(), ShipmentEvent.init(), CourierIntegrationState.init()]);
  });
  afterEach(() => {
    spies.forEach((s) => s.mockRestore());
    spies.length = 0;
  });

  it("prepareBooking and bookOne work with no options, and an actor without id or name still logs", async () => {
    const order = await newOrder();
    const p = await inA(() => service.prepareBooking(order._id));
    expect(p.eligible).toBe(true);

    stubBook(async () => ({ outcome: "unknown", error: { code: "COURIER_UNAVAILABLE" } }));
    const out = await inA(() => service.bookOne(order._id, { actor: {} }));
    expect(out.outcome).toBe("unknown");
    const events = await inA(() => ShipmentEvent.find({ shipment: out.shipment._id }).lean());
    expect(events.length).toBeGreaterThan(0);
    expect(events.every((e) => e.actor && e.actor.userId === null && e.actor.name === null)).toBe(true);
  });

  it("a COD override with no actor records no author", async () => {
    const order = await newOrder();
    stubBook(async () => ({ outcome: "unknown", error: { code: "COURIER_UNAVAILABLE" } }));
    const out = await inA(() => service.bookOne(order._id, {
      overrides: { codAmount: 900, codReason: "discount" }, canOverrideCod: true,
    }));
    const s = await inA(() => Shipment.findById(out.shipment._id).lean());
    expect(s.codOverride).toMatchObject({ original: 1060, reason: "discount", by: null });
    expect(s.createdBy).toBeNull();
  });

  it("providerCtx without a shipment id carries null", async () => {
    const { ctx } = await inA(() => service.loadContext());
    expect(service.providerCtx(ctx).shipmentId).toBeNull();
    expect(service.providerCtx(ctx, "abc").shipmentId).toBe("abc");
  });

  it("markFailed with no error detail stores the generic code and null details", async () => {
    const { shipment } = await settleable();
    const failed = await inA(() => service.markFailed(shipment));
    expect(failed).toMatchObject({ status: "failed", active: false });
    expect(failed.error).toMatchObject({ code: "COURIER_UNAVAILABLE", message: null, fields: null, httpStatus: null });
  });

  it("finalizeBooked with a bare result books with the defaults and a message-less alert", async () => {
    const { shipment } = await settleable();
    const booked = await inA(() => service.finalizeBooked(shipment, {
      outcome: "booked", consignmentId: "9001", serviceAlert: { code: "X" },
    }));
    expect(booked).toMatchObject({ status: "booked", providerStatus: "in_review", consignmentId: "9001", trackingCode: null, trackingLink: null });
    const alert = await inA(() => ShipmentEvent.findOne({ shipment: shipment._id, type: "service_alert" }).lean());
    expect(alert.text).toBeNull();
  });

  it("sendAndSettle: a non-validation rejection is a 502 and the shipment fails (default options)", async () => {
    const { shipment } = await settleable("booking");
    const { ctx } = await inA(() => service.loadContext());
    stubBook(async () => ({ outcome: "rejected", error: { code: "COURIER_AUTH_FAILED", message: "no" } }));
    const err = await inA(() => service.sendAndSettle(shipment, {}, ctx)).catch((e) => e);
    expect(err).toMatchObject({ code: "COURIER_UNAVAILABLE", statusCode: 502 });
    expect((await inA(() => Shipment.findById(shipment._id).lean())).status).toBe("failed");
  });

  it("sendAndSettle: a validation rejection with no fields still answers 422 with the shipment id", async () => {
    const { shipment } = await settleable("booking");
    const { ctx } = await inA(() => service.loadContext());
    stubBook(async () => ({ outcome: "rejected", error: { code: "COURIER_VALIDATION_FAILED" } }));
    const err = await inA(() => service.sendAndSettle(shipment, {}, ctx)).catch((e) => e);
    expect(err).toMatchObject({ code: "COURIER_VALIDATION_FAILED", statusCode: 422 });
    expect(err.data.shipmentId).toBe(String(shipment._id));
  });

  it("retry with no options refuses a shipment that is not failed", async () => {
    const { shipment } = await settleable();
    await expect(inA(() => service.retry(shipment._id))).rejects.toMatchObject({ code: "SHIPMENT_NOT_ELIGIBLE" });
  });

  it("retry with no options rebooks a failed shipment on the same document", async () => {
    const { shipment } = await settleable();
    await inA(() => service.markFailed(shipment));
    stubBook(async () => ({ outcome: "unknown", error: { code: "COURIER_UNAVAILABLE" } }));
    const out = await inA(() => service.retry(shipment._id));
    expect(String(out.shipment._id)).toBe(String(shipment._id));
    expect(out.outcome).toBe("unknown");
  });

  it("listReady with defaults pages by cursor and shows a null COD for an order it cannot compute", async () => {
    const first = await newOrder();
    const second = await newOrder({ paymentMethod: "sslcommerz", paymentStatus: "Pending" });
    const all = await inA(() => service.listReady());
    expect(all.items).toHaveLength(2);
    expect(all.nextCursor).toBeNull();
    const codOf = (o) => all.items.find((i) => String(i.order._id) === String(o._id)).codAmount;
    expect(codOf(second)).toBeNull();
    expect(codOf(first)).toBe(1060);
    const page = await inA(() => service.listReady({ limit: 1 }));
    expect(String(page.items[0].order._id)).toBe(String(second._id));
    expect(page.nextCursor).toBe(String(second._id));
    const next = await inA(() => service.listReady({ cursor: page.nextCursor, limit: 1 }));
    expect(String(next.items[0].order._id)).toBe(String(first._id));
    expect(next.nextCursor).toBeNull();
  });
});
