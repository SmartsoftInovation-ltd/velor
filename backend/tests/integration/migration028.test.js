const mongoose = require("mongoose");
const { useIntegrationApp } = require("../setup/integration");
const { tenantFactory } = require("../factories");
const { runForTenant } = require("../../src/tenancy/context");
const settings = require("../../src/settings/settings.service");
const migration = require("../../src/migrations/028-backfill-pathao-shipments");
const Order = require("../../src/models/order.model");
const Shipment = require("../../src/models/shipment.model");
const ShipmentEvent = require("../../src/models/shipmentEvent.model");
const { TEST_CREDS } = require("../fixtures/pathao");

const NOW = new Date("2026-06-01T12:00:00.000Z");
const DAY = 86400000;
const ago = (ms) => new Date(NOW.getTime() - ms);

describe("migration 028-backfill-pathao-shipments", () => {
  useIntegrationApp();
  let A;
  let B;
  let seq = 0;
  const inT = (tenant, fn) => runForTenant(tenant._id, fn);
  const inA = (fn) => inT(A, fn);

  // Orders are written raw, as the old courier screen left them
  const rawOrder = async (over = {}, tenant = A) => {
    seq += 1;
    const doc = {
      _id: new mongoose.Types.ObjectId(), tenantId: tenant._id, invoiceId: `ORD-${seq}`, orderStatus: "Shipped",
      paymentMethod: "cod", paymentStatus: "Pending", totalAmount: 1000, finalAmount: 1060, items: [],
      shippingInfo: { fullName: "Rahim Uddin", phone: "01712345678", address: "House 12, Dhanmondi, Dhaka" },
      createdAt: ago(3 * DAY), updatedAt: ago(2 * DAY),
      ...over,
      courier: { name: "pathao", trackingId: `DL-${seq}`, status: "Pending", shipmentId: null, updatedAt: ago(2 * DAY), ...(over.courier ?? {}) },
    };
    await Order.collection.insertOne(doc);
    return doc;
  };
  const run = (opts = {}, tenant = A) => migration.up({ tenant, now: NOW, ...opts });
  const shipmentOf = (order) => inA(() => Shipment.findOne({ order: order._id }).lean());

  beforeEach(async () => {
    A = await tenantFactory.create({ slug: "couriershop" });
    B = await tenantFactory.create({ slug: "othershop" });
    await settings.updateSection(A._id, "pathao", { enabled: true, environment: "sandbox", storeId: "130820", ...TEST_CREDS }, { allowReadOnly: true });
    settings.clearSettingsCache();
    await Promise.all([Shipment.init(), ShipmentEvent.init()]);
  });

  it("makes one legacy Shipment per Pathao order, links it, and leaves Steadfast and other stores alone", async () => {
    const order = await rawOrder();
    await rawOrder({ courier: { name: "Steadfast" } });
    await rawOrder({ courier: { trackingId: "" } });
    await rawOrder({}, B);
    expect((await run()).imported).toMatchObject({ orders: 1, created: 1, unrecognisedStatus: 0 });

    const s = await shipmentOf(order);
    expect(s).toMatchObject({
      provider: "pathao", source: "legacy", invoice: order.invoiceId, status: "booked", active: true, storeId: "130820",
      consignmentId: order.courier.trackingId, trackingCode: order.courier.trackingId, codAmount: 1060, importedFinal: false,
      recipient: { name: "Rahim Uddin", phone: "01712345678" },
    });
    expect(s.bookedAt).toEqual(ago(2 * DAY));
    expect(s.sync.nextPollAt.getTime()).toBeGreaterThan(NOW.getTime());
    const linked = await inA(() => Order.findById(order._id).lean());
    expect(String(linked.courier.shipmentId)).toBe(String(s._id));
    expect(linked.updatedAt).toEqual(order.updatedAt);
    expect(await inA(() => ShipmentEvent.countDocuments({ shipment: s._id }))).toBe(1);
    expect(await inT(B, () => Shipment.countDocuments({}))).toBe(0);
  });

  it.each([
    ["Pending", "booked", true],
    ["Pickup_Requested", "booked", true],
    ["In_Transit", "in_transit", true],
    ["Delivered", "delivered", true],
    ["Returned", "cancelled", true],
    ["Returned to Merchant", "cancelled", true],
    ["Something new", "booked", false],
    ["", "booked", false],
    [null, "booked", false],
  ])("maps the legacy status %p to %s", (raw, status, recognised) => {
    expect(migration.mapLegacyStatus(raw)).toMatchObject({ status, recognised });
  });

  it("marks a parcel finished before the switch as importedFinal", async () => {
    const order = await rawOrder({ courier: { status: "Delivered" } });
    await run();
    const s = await shipmentOf(order);
    expect(s).toMatchObject({ status: "delivered", importedFinal: true });
    expect(s.sync.finalAt).toBeInstanceOf(Date);
  });

  it("a second run writes nothing", async () => {
    await rawOrder();
    await run();
    expect((await run()).imported).toMatchObject({ created: 0, repaired: 0, skipped: { exists: 1 } });
    expect(await inA(() => Shipment.countDocuments({}))).toBe(1);
  });

  it("finishes an import that stopped before the order was linked", async () => {
    const order = await rawOrder();
    await run();
    await Order.collection.updateOne({ _id: order._id }, { $set: { "courier.shipmentId": null } });
    expect((await run()).imported.repaired).toBe(1);
    expect((await inA(() => Order.findById(order._id).lean())).courier.shipmentId).toBeTruthy();
  });

  it("skips an order it cannot import and never adds a shipment beside an active one", async () => {
    await rawOrder({ invoiceId: "" });
    await rawOrder({ shippingInfo: { fullName: "", phone: "", address: "" } });
    const busy = await rawOrder();
    await inA(() => Shipment.create({
      order: busy._id, provider: "steadfast", invoice: busy.invoiceId, status: "booked", codAmount: 1,
      recipient: { name: "X", phone: "01700000000", address: "Y" },
    }));
    expect((await run()).imported).toMatchObject({ orders: 3, created: 0, skipped: { noInvoice: 1, noRecipient: 1, activeShipment: 1 } });
  });

  it("gives an older Pathao shipment its first poll, but not one Pathao never confirmed", async () => {
    const ship = async (over) => (await inA(() => Shipment.create({
      order: new mongoose.Types.ObjectId(), provider: "pathao", invoice: `S-${(seq += 1)}`, status: "in_transit", consignmentId: `C-${seq}`,
      codAmount: 1, bookedAt: ago(DAY), recipient: { name: "X", phone: "01700000000", address: "Y" }, ...over,
    })))._id;
    const moving = await ship();
    const unknown = await ship({ status: "unknown_booking", consignmentId: null });
    expect((await run()).firstPoll).toEqual({ checked: 1, stamped: 1, nothingToHear: 0 });
    expect((await inA(() => Shipment.findById(moving).lean())).sync.nextPollAt).toBeInstanceOf(Date);
    expect((await inA(() => Shipment.findById(unknown).lean())).sync.nextPollAt).toBeNull();
  });

  it("dry run counts the work and writes nothing", async () => {
    const order = await rawOrder();
    expect(await run({ dryRun: true })).toMatchObject({ dryRun: true, imported: { created: 1 } });
    expect(await inA(() => Shipment.countDocuments({}))).toBe(0);
    expect((await inA(() => Order.findById(order._id).lean())).courier.shipmentId).toBeNull();
  });

  it("down removes only its own shipments and unlinks their orders", async () => {
    const order = await rawOrder();
    await run();
    const kept = await inA(() => Shipment.create({
      order: new mongoose.Types.ObjectId(), provider: "pathao", invoice: "KEEP", status: "booked", codAmount: 1,
      recipient: { name: "X", phone: "01700000000", address: "Y" },
    }));
    expect(await migration.down({ tenant: A })).toEqual({ deletedShipments: 1, deletedEvents: 1, unlinkedOrders: 1 });
    expect((await inA(() => Shipment.find({}).lean())).map((s) => String(s._id))).toEqual([String(kept._id)]);
    expect((await inA(() => Order.findById(order._id).lean())).courier.shipmentId ?? null).toBeNull();
  });
});
