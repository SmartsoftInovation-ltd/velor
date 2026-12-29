const nock = require("nock");
const mongoose = require("mongoose");
const { useIntegrationApp } = require("../setup/integration");
const { tenantFactory } = require("../factories");
const { runForTenant } = require("../../src/tenancy/context");
const settings = require("../../src/settings/settings.service");
const { TEST_BASE_URL, TEST_KEYS, loadFixture } = require("../fixtures/steadfast");
const Order = require("../../src/models/order.model");
const Shipment = require("../../src/models/shipment.model");
const service = require("../../src/service/couriers/shipment.service");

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
const snapshot = {
  recipient: { name: "Rahim Uddin", phone: "01712345678", address: "House 12, Road 5, Dhanmondi, Dhaka-1209" },
  codAmount: 1060,
};

describe("shipment.service previewBooking (H2 core, no Steadfast call)", () => {
  useIntegrationApp();
  let A;
  let B;
  const inA = (fn) => runForTenant(A._id, fn);
  const inB = (fn) => runForTenant(B._id, fn);

  const connect = async (tenant) => {
    await settings.updateSection(tenant._id, "steadfast", {
      enabled: true,
      baseUrl: TEST_BASE_URL,
      apiKey: TEST_KEYS.apiKey,
      secretKey: TEST_KEYS.secretKey,
    });
    settings.clearSettingsCache();
  };

  beforeAll(() => {
    nock.disableNetConnect();
    nock.enableNetConnect(/127\.0\.0\.1|localhost/);
  });
  afterAll(() => nock.enableNetConnect());

  beforeEach(async () => {
    A = await tenantFactory.create({ slug: "shop-a" });
    B = await tenantFactory.create({ slug: "shop-b" });
    await connect(A);
    await Shipment.init();
  });
  afterEach(() => nock.cleanAll());

  it("12. the fixture order is eligible and previews the exact create_order body", async () => {
    const order = await inA(() => Order.create(fixtureOrder()));
    const preview = await inA(() => service.previewBooking(order._id));
    expect(preview).toEqual({
      eligible: true,
      reasons: [],
      invoice: "SL-1A2B3C4D",
      codAmount: 1060,
      codOriginal: null,
      payload: loadFixture("create_order.request").body,
      fields: {},
      warnings: [],
      // Pathao Sprint 3: the courier the preview is for (no booking block: Steadfast has no stores)
      provider: "steadfast",
      label: "Steadfast",
      capabilities: expect.objectContaining({ stores: false, invoiceLookup: true }),
    });
    // Disabled net connect would have thrown on any outbound call
    expect(nock.pendingMocks()).toEqual([]);
  });

  it("12b. a COD override is shown with the computed original", async () => {
    const order = await inA(() => Order.create(fixtureOrder()));
    const preview = await inA(() => service.previewBooking(order._id, { codAmount: 1000, codReason: "x" }));
    expect(preview).toMatchObject({ eligible: true, codAmount: 1000, codOriginal: 1060 });
    expect(preview.payload.cod_amount).toBe(1000);
  });

  it("13. a phone Steadfast would refuse gives field errors and no payload", async () => {
    const order = await inA(() => Order.create(fixtureOrder()));
    const preview = await inA(() => service.previewBooking(order._id, { phone: "12345" }));
    expect(preview.eligible).toBe(true);
    expect(preview.payload).toBeNull();
    expect(preview.fields["recipient.phone"]).toEqual(expect.any(String));
    expect(preview.invoice).toBe("SL-1A2B3C4D");
  });

  it("13b. an ineligible order gives its reasons and no payload", async () => {
    const order = await inA(() => Order.create(fixtureOrder({ orderStatus: "Pending" })));
    const preview = await inA(() => service.previewBooking(order._id));
    expect(preview).toMatchObject({ eligible: false, invoice: "SL-1A2B3C4D", payload: null, codAmount: 1060, fields: {}, warnings: [] });
    expect(preview.reasons.map((r) => r.code)).toEqual(["ORDER_STATUS"]);
  });

  it("13c. an unpaid online order has no COD amount", async () => {
    const order = await inA(() => Order.create(fixtureOrder({ paymentMethod: "sslcommerz" })));
    const preview = await inA(() => service.previewBooking(order._id));
    expect(preview).toMatchObject({ eligible: false, codAmount: null, payload: null });
    expect(preview.reasons.map((r) => r.code)).toEqual(["UNPAID_ONLINE_ORDER"]);
  });

  it("14. an active shipment blocks the order; a cancelled one rebooks with -R1", async () => {
    const order = await inA(() => Order.create(fixtureOrder()));
    const active = await inA(() =>
      Shipment.create({ order: order._id, provider: "steadfast", invoice: "SL-1A2B3C4D", status: "booked", active: true, ...snapshot }),
    );
    const blocked = await inA(() => service.previewBooking(order._id));
    expect(blocked.eligible).toBe(false);
    expect(blocked.reasons[0].code).toBe("ALREADY_SHIPPED");
    expect(blocked.payload).toBeNull();

    await inA(() => Shipment.updateOne({ _id: active._id }, { $set: { status: "cancelled", active: false } }));
    const rebook = await inA(() => service.previewBooking(order._id));
    expect(rebook).toMatchObject({ eligible: true, invoice: "SL-1A2B3C4D-R1" });
    expect(rebook.payload.invoice).toBe("SL-1A2B3C4D-R1");
  });

  it("14b. a failed shipment asks for a retry; prepareBooking can ignore it for that retry", async () => {
    const order = await inA(() => Order.create(fixtureOrder()));
    const failed = await inA(() =>
      Shipment.create({ order: order._id, provider: "steadfast", invoice: "SL-1A2B3C4D", status: "failed", active: false, ...snapshot }),
    );
    const preview = await inA(() => service.previewBooking(order._id));
    expect(preview.reasons.map((r) => r.code)).toEqual(["RETRY_EXISTING"]);
    expect(preview.retryShipmentId).toBe(String(failed._id));

    const state = await inA(() => service.findBookingState(order._id));
    expect(state.activeShipment).toBeNull();
    expect(String(state.failedShipment._id)).toBe(String(failed._id));

    const prepared = await inA(() => service.prepareBooking(order._id, {}, { attempt: failed.attempt, ignoreFailed: true }));
    expect(prepared).toMatchObject({ eligible: true, attempt: 1, reasons: [] });
    expect(String(prepared.state.failedShipment._id)).toBe(String(failed._id));
    expect(String(prepared.order._id)).toBe(String(order._id));
    expect(prepared.input.invoice).toBe("SL-1A2B3C4D");
    expect(prepared.mapped.ok).toBe(true);
    expect(prepared.ctx.provider).toBe("steadfast");
    expect(prepared.provider.name).toBe("steadfast");
  });

  describe("16. retry preview (shipmentId)", () => {
    const failedFor = (inX, order, over = {}) =>
      inX(() => Shipment.create({
        order: order._id, provider: "steadfast", invoice: "SL-1A2B3C4D", status: "failed", active: false, ...snapshot, ...over,
      }));

    it("previews the failed shipment's re-send: same invoice, the store's defaults, eligible with a payload", async () => {
      await settings.updateSection(A._id, "steadfast", { defaultNote: "Handle with care", defaultDeliveryType: "hub" });
      settings.clearSettingsCache();
      const order = await inA(() => Order.create(fixtureOrder()));
      const failed = await failedFor(inA, order);

      const preview = await inA(() => service.previewBooking(order._id, {}, { shipmentId: failed._id }));
      expect(preview).toMatchObject({ eligible: true, reasons: [], invoice: "SL-1A2B3C4D", fields: {} });
      expect(preview.payload).toMatchObject({
        invoice: "SL-1A2B3C4D",
        recipient_name: "Rahim Uddin",
        recipient_address: "House 12, Road 5, Dhanmondi, Dhaka-1209",
        delivery_type: 1,
        note: "Handle with care | Call before delivery",
      });
      // Without shipmentId the same order still asks for a retry
      expect((await inA(() => service.previewBooking(order._id))).reasons.map((r) => r.code)).toEqual(["RETRY_EXISTING"]);
    });

    it("keeps the stored invoice even if the order's invoice changed since", async () => {
      const order = await inA(() => Order.create(fixtureOrder()));
      const failed = await failedFor(inA, order);
      await inA(() => Order.updateOne({ _id: order._id }, { $set: { invoiceId: "SL-EDITED01" } }));
      const preview = await inA(() => service.previewBooking(order._id, {}, { shipmentId: failed._id }));
      expect(preview.invoice).toBe("SL-1A2B3C4D");
      expect(preview.payload.invoice).toBe("SL-1A2B3C4D");
    });

    it("an override note is previewed as the complete note, without the default again", async () => {
      await settings.updateSection(A._id, "steadfast", { defaultNote: "Fragile" });
      settings.clearSettingsCache();
      const order = await inA(() => Order.create(fixtureOrder()));
      const edited = await inA(() => service.previewBooking(order._id, { note: "Call first | Fragile" }));
      expect(edited.payload.note).toBe("Call first | Fragile");
      const plain = await inA(() => service.previewBooking(order._id));
      expect(plain.payload.note).toBe("Fragile | Call before delivery");
    });

    it("applies overrides to the retry preview", async () => {
      const order = await inA(() => Order.create(fixtureOrder()));
      const failed = await failedFor(inA, order);
      const preview = await inA(() => service.previewBooking(order._id, { deliveryType: "hub" }, { shipmentId: failed._id }));
      expect(preview.payload.delivery_type).toBe(1);
    });

    it("another store's shipment is a 404", async () => {
      await connect(B);
      const orderB = await inB(() => Order.create(fixtureOrder()));
      const failedB = await failedFor(inB, orderB);
      const orderA = await inA(() => Order.create(fixtureOrder()));
      await expect(inA(() => service.previewBooking(orderA._id, {}, { shipmentId: failedB._id })))
        .rejects.toMatchObject({ statusCode: 404, message: "Shipment not found" });
    });

    it("a shipment of a different order is a 404", async () => {
      const order = await inA(() => Order.create(fixtureOrder()));
      const other = await inA(() => Order.create(fixtureOrder({ invoiceId: "SL-OTHER001" })));
      const failed = await failedFor(inA, other);
      await expect(inA(() => service.previewBooking(order._id, {}, { shipmentId: failed._id })))
        .rejects.toMatchObject({ statusCode: 404 });
    });

    it("a shipment that is not failed is refused with SHIPMENT_NOT_ELIGIBLE", async () => {
      const order = await inA(() => Order.create(fixtureOrder()));
      const booked = await failedFor(inA, order, { status: "booked", active: true });
      await expect(inA(() => service.previewBooking(order._id, {}, { shipmentId: booked._id })))
        .rejects.toMatchObject({ statusCode: 422, code: "SHIPMENT_NOT_ELIGIBLE" });
    });
  });

  it("15. an unknown order is a 404", async () => {
    await expect(inA(() => service.previewBooking(new mongoose.Types.ObjectId()))).rejects.toMatchObject({
      statusCode: 404, message: "Order not found",
    });
  });

  it("15b. a store without Steadfast keys is not configured", async () => {
    const order = await inB(() => Order.create(fixtureOrder()));
    await expect(inB(() => service.previewBooking(order._id))).rejects.toMatchObject({ code: "COURIER_NOT_CONFIGURED", statusCode: 422 });
  });

  it("15c. another store's order is a 404", async () => {
    const order = await inB(() => Order.create(fixtureOrder()));
    await expect(inA(() => service.previewBooking(order._id))).rejects.toMatchObject({ statusCode: 404 });
  });

  it("loadContext gives the native context and the provider", async () => {
    const { ctx, provider } = await inA(() => service.loadContext());
    expect(ctx).toMatchObject({ provider: "steadfast", baseUrl: TEST_BASE_URL, options: { bookableFrom: "confirmed" } });
    expect(provider.name).toBe("steadfast");
  });
});
