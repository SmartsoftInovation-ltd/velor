const mongoose = require("mongoose");
const { useIntegrationApp } = require("../setup/integration");
const { api } = require("../helpers/api");
const { tenantFactory } = require("../factories");
const { createUserIn, tokenFor } = require("../helpers/auth");
const settings = require("../../src/settings/settings.service");
const migration = require("../../src/migrations/022-backfill-steadfast-shipments");
const Order = require("../../src/models/order.model");
const Shipment = require("../../src/models/shipment.model");
const ShipmentEvent = require("../../src/models/shipmentEvent.model");
const { runForTenant } = require("../../src/tenancy/context");
const { runPollScheduler } = require("../../src/jobs/courierPollScheduler.job");
const { codSummary } = require("../../src/service/couriers/courierPayout.service");
const { overview, listAttention } = require("../../src/service/couriers/shipmentQuery.service");
const { listReturns, receiveReturn } = require("../../src/service/couriers/courierReturn.service");

const SHIP = { fullName: "Rahim Uddin", phone: "01712345678", address: "House 12, Dhanmondi, Dhaka" };

describe("migration 022-backfill-steadfast-shipments", () => {
  const ctx = useIntegrationApp();
  let A;
  let B;
  const inA = (fn) => runForTenant(A._id, fn);
  const inB = (fn) => runForTenant(B._id, fn);

  // Orders are written raw, as the old courier screen left them
  const rawOrder = (tenant, over = {}) => {
    const doc = {
      _id: new mongoose.Types.ObjectId(),
      tenantId: tenant._id,
      invoiceId: `SL-${new mongoose.Types.ObjectId().toString().slice(-8)}`,
      orderStatus: "Confirmed",
      paymentMethod: "cod",
      paymentStatus: "Pending",
      totalAmount: 1000,
      finalAmount: 1060,
      items: [],
      shippingInfo: { ...SHIP },
      createdAt: new Date("2026-01-01"),
      updatedAt: new Date("2026-01-02"),
      courier: { name: "Steadfast", trackingId: "TRK-1", status: "in_review", shipmentId: null },
      ...over,
    };
    return Order.collection.insertOne(doc).then(() => doc);
  };
  const run = (tenant = A, opts) => migration.up({ tenant, ...(opts || {}) });

  beforeEach(async () => {
    A = await tenantFactory.create({ slug: "couriershop" });
    B = await tenantFactory.create({ slug: "othershop" });
    await Promise.all([Shipment.init(), ShipmentEvent.init()]);
  });

  it("1. makes one legacy Shipment per Steadfast order, links the order, and leaves other couriers alone", async () => {
    const first = await rawOrder(A, {
      courier: {
        name: "Steadfast", trackingId: "15BAE3C5", status: "in_review", shipmentId: null,
        rawResponse: { consignment: { consignment_id: 1424107, status: "in_review", cod_amount: 1060, tracking_link: "https://steadfast.com.bd/t/15BAE3C5", created_at: "2026-01-01T10:00:00.000Z" } },
      },
    });
    const second = await rawOrder(A, { courier: { name: "steadfast", trackingId: "TRK-2", status: "delivered", shipmentId: null } });
    const pathao = await rawOrder(A, { courier: { name: "Pathao", trackingId: "PTH-1", status: "pending", shipmentId: null } });

    const result = await run();
    expect(result).toMatchObject({ orders: 2, created: 2, skipped: { exists: 0, noInvoice: 0, duplicateInvoice: 0, noRecipient: 0 } });
    expect(typeof result.down).toBe("string");

    const ships = await inA(() => Shipment.find({}).sort({ createdAt: 1 }).lean());
    expect(ships).toHaveLength(2);
    const s1 = ships.find((s) => String(s.order) === String(first._id));
    const s2 = ships.find((s) => String(s.order) === String(second._id));
    expect(s1).toMatchObject({
      source: "legacy", provider: "steadfast", invoice: first.invoiceId, attempt: 1, status: "booked", active: true,
      consignmentId: "1424107", trackingCode: "15BAE3C5", trackingLink: "https://steadfast.com.bd/t/15BAE3C5",
      codAmount: 1060, deliveryType: "home", createdBy: null,
      recipient: { name: "Rahim Uddin", phone: "01712345678", address: "House 12, Dhanmondi, Dhaka" },
    });
    expect(s1.bookedAt).toEqual(new Date("2026-01-01T10:00:00.000Z"));
    expect(s1.sync.nextPollAt).toBeInstanceOf(Date);
    expect(s2).toMatchObject({ status: "delivered", active: true, trackingCode: "TRK-2", consignmentId: null, codAmount: 1060 });
    expect(s2.sync.nextPollAt).toBeInstanceOf(Date);

    const orders = await inA(() => Order.find({}).lean());
    const byId = (id) => orders.find((o) => String(o._id) === String(id));
    expect(String(byId(first._id).courier.shipmentId)).toBe(String(s1._id));
    expect(byId(first._id).courier.consignmentId).toBe("1424107");
    expect(String(byId(second._id).courier.shipmentId)).toBe(String(s2._id));
    expect(byId(pathao._id).courier.shipmentId ?? null).toBeNull();

    const events = await inA(() => ShipmentEvent.find({ shipment: s1._id }).lean());
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ type: "note", source: "system", text: "Imported from the old courier screen" });
  });

  it("1b. an empty courier.status falls back to the raw consignment status, not exception", async () => {
    const order = await rawOrder(A, {
      courier: { name: "Steadfast", trackingId: "T-E", status: "", shipmentId: null, rawResponse: { consignment: { status: "delivered" } } },
    });
    await run();
    expect(await inA(() => Shipment.findOne({ order: order._id }).lean())).toMatchObject({ status: "delivered", providerStatus: "delivered" });
  });

  it("2. a re-run creates nothing: the linked orders are counted under exists", async () => {
    await rawOrder(A);
    await rawOrder(A, { courier: { name: "Steadfast", trackingId: "TRK-2", status: "delivered", shipmentId: null } });
    await run();
    const again = await run();
    expect(again).toMatchObject({ orders: 2, created: 0, skipped: { exists: 2, noInvoice: 0, duplicateInvoice: 0, noRecipient: 0 } });
    expect(await inA(() => Shipment.countDocuments({}))).toBe(2);
    expect(await inA(() => ShipmentEvent.countDocuments({}))).toBe(2);
  });

  it("3. skips an invoice a v2 shipment already uses, a missing recipient and a missing invoice, without throwing", async () => {
    const taken = await rawOrder(A, { invoiceId: "SL-TAKEN" });
    const other = await rawOrder(A, { invoiceId: "SL-OTHER", courier: { name: "Steadfast", trackingId: "T-O", status: "in_review", shipmentId: null } });
    // A v2 shipment on another order already holds the invoice (provider + invoice is unique)
    await inA(() => Shipment.create({
      order: other._id, provider: "steadfast", invoice: "SL-TAKEN", status: "booked", consignmentId: "77",
      recipient: { name: "X", phone: "01700000000", address: "Y" }, codAmount: 1,
    }));
    const noPhone = await rawOrder(A, { shippingInfo: { fullName: "No Phone", address: "Somewhere" } });
    await rawOrder(A, { invoiceId: "" });
    // The linked order (other) is also a legacy candidate: it has a shipment, so it counts as exists

    const result = await run();
    expect(result.skipped).toEqual({ exists: 1, noInvoice: 1, duplicateInvoice: 1, noRecipient: 1, rebooked: 0 });
    expect(result.created).toBe(0);
    expect(await inA(() => Order.findById(taken._id).lean()).then((o) => o.courier.shipmentId ?? null)).toBeNull();
    expect(await inA(() => Order.findById(noPhone._id).lean()).then((o) => o.courier.shipmentId ?? null)).toBeNull();
  });

  it("3b. an adopted shipment already holding the consignment id counts as exists, not a crash", async () => {
    const mine = await rawOrder(A, {
      courier: { name: "Steadfast", trackingId: "T-C", status: "in_review", shipmentId: null,
        rawResponse: { consignment: { consignment_id: 555 } } },
    });
    const elsewhere = await rawOrder(A, { courier: { name: "Pathao", trackingId: "P", status: "x", shipmentId: null } });
    await inA(() => Shipment.create({
      order: elsewhere._id, provider: "steadfast", invoice: "SL-ELSEWHERE", status: "booked", consignmentId: "555",
      recipient: { name: "X", phone: "01700000000", address: "Y" }, codAmount: 1,
    }));
    const result = await run();
    expect(result.created).toBe(0);
    expect(result.skipped.exists).toBe(1);
    expect(await inA(() => Order.findById(mine._id).lean()).then((o) => o.courier.shipmentId ?? null)).toBeNull();
  });

  it("4. one tenant's run touches nothing in another", async () => {
    await rawOrder(A);
    await rawOrder(B);
    const result = await run(A);
    expect(result.created).toBe(1);
    expect(await inB(() => Shipment.countDocuments({}))).toBe(0);
    expect((await run(B)).created).toBe(1);
    expect(await inA(() => Shipment.countDocuments({}))).toBe(1);
    expect(result.down).toMatch(/source: "legacy"/);
    expect(result.down).toMatch(/ShipmentEvents/);
  });

  it("5. the backfilled orders hold the booking lock and the poll scheduler picks them up", async () => {
    await settings.updateSection(A._id, "steadfast", { enabled: true, apiKey: "k-api-0001", secretKey: "k-sec-0002", courierV2: true });
    settings.clearSettingsCache();
    const owner = await createUserIn(A, { owner: true });
    const legacy = await rawOrder(A, { invoiceId: "SL-LEGACY1" });
    const fresh = await rawOrder(A, { invoiceId: "SL-FRESH001", courier: { name: null, trackingId: null, status: "pending", shipmentId: null } });
    const now = new Date();
    await run(A, { now });

    const ready = await api(ctx.server, { token: tokenFor(owner), tenant: "couriershop" }).get("/shipments/ready").expect(200);
    const ids = ready.body.data.items.map((i) => i.orderId);
    expect(ids).toContain(String(fresh._id));
    expect(ids).not.toContain(String(legacy._id));

    const enqueue = jest.fn().mockResolvedValue(true);
    const out = await runPollScheduler({ now: new Date(now.getTime() + 60000), enqueue });
    expect(out.queued).toBe(1);
    expect(String(enqueue.mock.calls[0][0]._id)).toBe(String((await inA(() => Shipment.findOne({ order: legacy._id }).lean()))._id));
  });
  it("6. odd legacy data: an unparsable date, a bad COD amount, an unpaid online order, no shipping info, no status and no dates", async () => {
    const badDate = await rawOrder(A, { courier: { name: "Steadfast", trackingId: "T-1", status: "delivered", shipmentId: null, rawResponse: { consignment: { created_at: "not a date", cod_amount: "abc" } } } });
    const unpaid = await rawOrder(A, { paymentMethod: "sslcommerz", paymentStatus: "pending" });
    const noInfo = await rawOrder(A, { shippingInfo: undefined });
    const bare = await rawOrder(A, { updatedAt: undefined, courier: { name: "Steadfast", trackingId: "T-2", shipmentId: null } });
    const now = new Date("2026-06-01T00:00:00Z");
    const out = await run(A, { now });
    expect(out).toMatchObject({ orders: 4, created: 3, skipped: { noRecipient: 1 } });
    expect(await inA(() => Shipment.findOne({ order: badDate._id }).lean())).toMatchObject({ codAmount: 0, status: "delivered" });
    expect((await inA(() => Shipment.findOne({ order: badDate._id }).lean())).bookedAt).toEqual(new Date("2026-01-02"));
    expect(await inA(() => Shipment.findOne({ order: unpaid._id }).lean())).toMatchObject({ codAmount: 0 });
    expect(await inA(() => Shipment.findOne({ order: noInfo._id }).lean())).toBeNull();
    expect((await inA(() => Shipment.findOne({ order: bare._id }).lean())).bookedAt).toEqual(now);
  });

  it("8. T7: a half-done import (legacy Shipment written, order not linked, no event) is repaired on the next run", async () => {
    const order = await rawOrder(A, {
      courier: { name: "Steadfast", trackingId: "T-H", status: "in_review", shipmentId: null, rawResponse: { consignment: { consignment_id: 9001 } } },
    });
    // The first run crashed right after Shipment.create: the order link and the import event never happened
    const [ship] = await inA(() => Shipment.create([{
      order: order._id, provider: "steadfast", invoice: order.invoiceId, status: "booked", consignmentId: "9001",
      trackingCode: "T-H", recipient: { name: "X", phone: "01700000000", address: "Y" }, codAmount: 1, source: "legacy",
    }]));
    const orderUpdatedAt = (await inA(() => Order.findById(order._id).lean())).updatedAt;

    const second = await run();
    expect(second).toMatchObject({ orders: 1, created: 0, repaired: 1, skipped: { exists: 0, noInvoice: 0, duplicateInvoice: 0, noRecipient: 0 } });
    const linked = await inA(() => Order.findById(order._id).lean());
    expect(String(linked.courier.shipmentId)).toBe(String(ship._id));
    expect(linked.courier.consignmentId).toBe("9001");
    // timestamps false: the order's own update time is not moved by the repair
    expect(linked.updatedAt).toEqual(orderUpdatedAt);
    const events = await inA(() => ShipmentEvent.find({ shipment: ship._id }).lean());
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ type: "note", source: "system", dedupeKey: "legacy-import", text: "Imported from the old courier screen" });

    const third = await run();
    expect(third).toMatchObject({ orders: 1, created: 0, repaired: 0, skipped: { exists: 1 } });
    expect(await inA(() => ShipmentEvent.countDocuments({ shipment: ship._id }))).toBe(1);
    expect(await inA(() => Shipment.countDocuments({}))).toBe(1);
  });

  it("8b. T7: a linked order whose import event is missing gets the event (repaired), and an existing event is not doubled", async () => {
    const order = await rawOrder(A);
    await run();
    const ship = await inA(() => Shipment.findOne({ order: order._id }).lean());
    await inA(() => ShipmentEvent.deleteMany({ shipment: ship._id }));
    const again = await run();
    expect(again).toMatchObject({ created: 0, repaired: 1, skipped: { exists: 0 } });
    expect(await inA(() => ShipmentEvent.countDocuments({ shipment: ship._id, dedupeKey: "legacy-import" }))).toBe(1);
    // A non-legacy shipment on an unlinked order is never "repaired": it is someone else's booking
    const v2 = await rawOrder(A, { courier: { name: "Steadfast", trackingId: "T-V", status: "in_review", shipmentId: null } });
    await inA(() => Shipment.create({
      order: v2._id, provider: "steadfast", invoice: v2.invoiceId, status: "booked", consignmentId: "4242",
      recipient: { name: "X", phone: "01700000000", address: "Y" }, codAmount: 1,
    }));
    const last = await run();
    expect(last).toMatchObject({ created: 0, repaired: 0, skipped: { exists: 2 } });
    expect((await inA(() => Order.findById(v2._id).lean())).courier.shipmentId ?? null).toBeNull();
  });

  it("8c. T7 I1: an order re-booked on the old screen (new tracking, link dropped) is never re-linked to its old legacy Shipment", async () => {
    const order = await rawOrder(A, { courier: { name: "Steadfast", trackingId: "T-OLD", status: "cancelled", shipmentId: null, rawResponse: { consignment: { consignment_id: 111 } } } });
    await run();
    const old = await inA(() => Shipment.findOne({ order: order._id }).lean());
    expect(old.trackingCode).toBe("T-OLD");
    // The legacy SteadFastCourier.createOrder replaces order.courier whole: new tracking, no shipmentId
    await Order.collection.updateOne({ _id: order._id }, { $set: { courier: { name: "Steadfast", trackingId: "T-NEW", status: "in_review", consignmentId: "222", rawResponse: { consignment: { consignment_id: 222 } } } } });

    const again = await run();
    expect(again).toMatchObject({ orders: 1, created: 0, repaired: 0, skipped: { exists: 0, rebooked: 1 } });
    const after = await inA(() => Order.findById(order._id).lean());
    expect(after.courier.shipmentId ?? null).toBeNull();
    expect(after.courier.consignmentId).toBe("222");
    expect(await inA(() => Shipment.countDocuments({}))).toBe(1);
  });

  it("7. runs with its default clock, and rethrows a failure that is not a duplicate key", async () => {
    await rawOrder(A);
    const create = jest.spyOn(Shipment, "create").mockRejectedValueOnce(new Error("disk full"));
    await expect(run()).rejects.toThrow("disk full");
    create.mockRestore();
    const out = await inA(() => migration.backfill());
    expect(out.created).toBe(1);
  });
  describe("final I2/I3/I5: dates, COD, overview, attention and returns of migrated parcels", () => {
    const NOW = new Date("2026-06-01T00:00:00Z");
    const shipOf = (order) => inA(() => Shipment.findOne({ order: order._id }).lean());

    it("I2. createdAt is the order's own date, and a parcel already final gets finalAt from Steadfast's or the order's time, never now", async () => {
      const delivered = await rawOrder(A, {
        createdAt: new Date("2025-02-01T06:00:00Z"),
        updatedAt: new Date("2025-02-09T06:00:00Z"),
        courier: {
          name: "Steadfast", trackingId: "T-D", status: "delivered", shipmentId: null, updatedAt: new Date("2025-02-04T06:00:00Z"),
          rawResponse: { consignment: { created_at: "2025-02-01T07:00:00.000Z" }, updated_at: "2025-02-03 12:00:00" },
        },
      });
      const viaOrder = await rawOrder(A, {
        createdAt: new Date("2025-03-01T06:00:00Z"),
        updatedAt: new Date("2025-03-09T06:00:00Z"),
        courier: { name: "Steadfast", trackingId: "T-C", status: "cancelled", shipmentId: null, updatedAt: new Date("2025-03-05T06:00:00Z") },
      });
      const bare = await rawOrder(A, {
        createdAt: new Date("2025-04-01T06:00:00Z"),
        updatedAt: new Date("2025-04-02T06:00:00Z"),
        courier: { name: "Steadfast", trackingId: "T-P", status: "partial_delivered", shipmentId: null },
      });
      const moving = await rawOrder(A, { createdAt: new Date("2026-05-20T06:00:00Z"), courier: { name: "Steadfast", trackingId: "T-M", status: "pending", shipmentId: null } });
      await run(A, { now: NOW });

      const d = await shipOf(delivered);
      expect(d.createdAt).toEqual(new Date("2025-02-01T06:00:00Z"));
      // Steadfast's own time (Dhaka, +06:00) wins over the order's
      expect(d.sync.finalAt).toEqual(new Date("2025-02-03T06:00:00Z"));
      expect(d.importedFinal).toBe(true);
      const c = await shipOf(viaOrder);
      expect(c.createdAt).toEqual(new Date("2025-03-01T06:00:00Z"));
      expect(c.sync.finalAt).toEqual(new Date("2025-03-05T06:00:00Z"));
      expect(c.importedFinal).toBe(true);
      const p = await shipOf(bare);
      expect(p.sync.finalAt).toEqual(new Date("2025-04-02T06:00:00Z"));
      expect(p.importedFinal).toBe(true);
      // No dates usable before the migration: the booking date, and createdAt follows it
      const odd = await rawOrder(A, {
        createdAt: undefined,
        updatedAt: new Date("2027-01-01T00:00:00Z"),
        courier: { name: "Steadfast", trackingId: "T-O", status: "delivered", shipmentId: null, rawResponse: { consignment: { created_at: "2025-05-01T00:00:00.000Z", updated_at: "2025-05-03T00:00:00.000Z" } } },
      });
      await run(A, { now: NOW });
      const o = await shipOf(odd);
      expect(o.createdAt).toEqual(new Date("2025-05-01T00:00:00Z"));
      expect(o.sync.finalAt).toEqual(new Date("2025-05-03T00:00:00Z"));
      const future = await rawOrder(A, { updatedAt: new Date("2027-01-01T00:00:00Z"), courier: { name: "Steadfast", trackingId: "T-FU", status: "delivered", shipmentId: null, rawResponse: { consignment: { created_at: "2025-06-01T00:00:00.000Z" } } } });
      await run(A, { now: NOW });
      expect((await shipOf(future)).sync.finalAt).toEqual(new Date("2025-06-01T00:00:00Z"));
      const m = await shipOf(moving);
      expect(m.createdAt).toEqual(new Date("2026-05-20T06:00:00Z"));
      expect(m.sync.finalAt ?? null).toBeNull();
      expect(m.importedFinal).toBe(false);
    });

    it("I2. Overview and COD: no spike on the migration day, a real delivery time, and history not shown as outstanding", async () => {
      await rawOrder(A, {
        createdAt: new Date("2026-04-10T06:00:00Z"),
        updatedAt: new Date("2026-04-12T06:00:00Z"),
        courier: { name: "Steadfast", trackingId: "T-1", status: "delivered", shipmentId: null, rawResponse: { consignment: { created_at: "2026-04-10T06:00:00.000Z", cod_amount: 900 } } },
      });
      // Delivered 2 days before the switch: payout sync can still match it, so it stays outstanding (N1)
      await rawOrder(A, {
        createdAt: new Date("2026-05-28T06:00:00Z"),
        updatedAt: new Date("2026-05-30T06:00:00Z"),
        courier: { name: "Steadfast", trackingId: "T-2", status: "delivered", shipmentId: null, rawResponse: { consignment: { created_at: "2026-05-28T06:00:00.000Z", cod_amount: 250 } } },
      });
      await run(A, { now: NOW });
      const out = await inA(() => overview({ from: new Date("2026-04-01T00:00:00Z"), to: new Date("2026-06-01T23:59:59Z"), now: NOW }));
      expect(out.counts.delivered).toBe(2);
      expect(out.avgHoursToDeliver).toBe(48);
      expect(out.daily.find((x) => x.date === "2026-04-12").delivered).toBe(1);
      expect(out.daily.find((x) => x.date === "2026-06-01").delivered).toBe(0);
      expect(out.cod).toMatchObject({ delivered: 1150, paidOut: 0, outstanding: 250, unreconciled: 900 });
      const all = await inA(() => codSummary({ now: NOW }));
      expect(all).toMatchObject({ outstanding: 250, unreconciled: 900 });
    });

    it("I2. attention: a legacy parcel still moving after 45 days is stale; a legacy final one is not", async () => {
      const stuck = await rawOrder(A, { createdAt: new Date("2026-03-01T06:00:00Z"), courier: { name: "Steadfast", trackingId: "T-S", status: "pending", shipmentId: null } });
      await rawOrder(A, { createdAt: new Date("2026-03-01T06:00:00Z"), courier: { name: "Steadfast", trackingId: "T-F", status: "delivered", shipmentId: null } });
      const recent = await rawOrder(A, { createdAt: new Date("2026-05-25T06:00:00Z"), courier: { name: "Steadfast", trackingId: "T-R", status: "pending", shipmentId: null } });
      await run(A, { now: NOW });
      const { items } = await inA(() => listAttention({ now: NOW }));
      expect(items.map((i) => [String(i.shipment.order), i.reason])).toEqual([[String(stuck._id), "stale"]]);
      expect(items.some((i) => String(i.shipment.order) === String(recent._id))).toBe(false);
    });

    it("I3. a parcel already cancelled or part-delivered at migration is not receivable and stays out of the to-receive and coming-back lists", async () => {
      const cancelled = await rawOrder(A, { orderStatus: "Courier", courier: { name: "Steadfast", trackingId: "T-X", status: "cancelled", shipmentId: null } });
      const partial = await rawOrder(A, { orderStatus: "Courier", courier: { name: "Steadfast", trackingId: "T-Y", status: "partial_delivered", shipmentId: null } });
      await run(A, { now: NOW });
      const sc = await shipOf(cancelled);
      // Steadfast later reports the return received: still not ours to restock
      await inA(() => Shipment.updateOne({ _id: sc._id }, { $set: { returnProgress: { providerStatus: "cancelled_return_received", at: NOW } } }));
      for (const tab of ["to-receive", "coming-back"]) {
        const { items, counts } = await inA(() => listReturns({ tab }));
        expect(items).toEqual([]);
        expect(counts[tab]).toBe(0);
      }
      const err = await inA(() => receiveReturn(sc._id, { lines: [{ productId: String(new mongoose.Types.ObjectId()), quantity: 1 }] })).catch((e) => e);
      expect(err.statusCode).toBe(422);
      expect(err.data.reasons[0]).toMatchObject({ code: "NOT_RECEIVABLE" });
      expect(err.data.reasons[0].message).toMatch(/before the switch/);
      const sp = await shipOf(partial);
      await expect(inA(() => receiveReturn(sp._id, { lines: [{ productId: String(new mongoose.Types.ObjectId()), quantity: 1 }] }))).rejects.toMatchObject({ statusCode: 422 });
    });
  });
});
