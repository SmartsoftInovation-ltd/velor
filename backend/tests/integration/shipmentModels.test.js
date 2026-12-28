const mongoose = require("mongoose");
const { connectTestDb, disconnectTestDb } = require("../helpers/db");
const { runForTenant, runAsPlatform } = require("../../src/tenancy/context");
const { inTransaction } = require("../../src/utils/transaction.util");
const Shipment = require("../../src/models/shipment.model");
const ShipmentEvent = require("../../src/models/shipmentEvent.model");
const Order = require("../../src/models/order.model");

const A = new mongoose.Types.ObjectId();
const B = new mongoose.Types.ObjectId();
const inA = (fn) => runForTenant(A, fn);
const inB = (fn) => runForTenant(B, fn);

const base = (over = {}) => ({
  order: new mongoose.Types.ObjectId(),
  provider: "steadfast",
  invoice: "SL-1",
  recipient: { name: "Rahim", phone: "01712345678", address: "House 12, Dhaka" },
  codAmount: 1060,
  ...over,
});

describe("Shipment and ShipmentEvent models", () => {
  beforeAll(async () => {
    await connectTestDb();
    await Promise.all([Shipment.init(), ShipmentEvent.init(), Order.init()]);
  });
  afterAll(disconnectTestDb);

  it("declares every index with tenantId first, partial where required, never sparse", () => {
    const indexes = Shipment.schema.indexes();
    const find = (keys) => indexes.find(([f]) => JSON.stringify(f) === JSON.stringify({ tenantId: 1, ...keys }));
    const order = find({ order: 1 });
    expect(order[1]).toMatchObject({ unique: true, partialFilterExpression: expect.objectContaining({ active: true }) });
    expect(find({ provider: 1, invoice: 1 })[1].unique).toBe(true);
    expect(find({ provider: 1, consignmentId: 1 })[1]).toMatchObject({ unique: true });
    expect(find({ trackingCode: 1 })).toBeDefined();
    expect(find({ status: 1, createdAt: -1 })).toBeDefined();
    expect(find({ "sync.nextPollAt": 1 })).toBeDefined();
    expect(find({ batch: 1 })).toBeDefined();
    expect(find({ "providerCancelRequest.verifyStatus": 1 })).toBeDefined();
    expect(find({ createdAt: -1 })).toBeDefined();
    // H7 / H18 keyset pages walk one store's shipments in _id order
    expect(find({ _id: -1 })).toBeDefined();
    // the poll scheduler reads cancelled parcels (not active) through their own partial index
    expect(find({ status: 1, "sync.nextPollAt": 1 })[1].partialFilterExpression).toEqual({ status: "cancelled" });
    // H19 overview: the daily booked series and the newest deliveries
    expect(find({ bookedAt: -1 })).toBeDefined();
    expect(find({ "sync.finalAt": -1 })).toBeDefined();
    // the plugin adds its own {tenantId: 1} index on top of the fourteen declared ones
    expect(indexes).toHaveLength(17); // +2 Pathao indexes
    indexes.forEach(([fields, options]) => {
      // the sweeper index is the one cross-tenant read: it leads with nextAt on purpose
      if (fields["reconcile.nextAt"]) {
        expect(options.partialFilterExpression).toEqual({ status: { $in: ["booking", "unknown_booking"] } });
      } else {
        expect(Object.keys(fields)[0]).toBe("tenantId");
      }
      expect(options.sparse).toBeFalsy();
    });
    ShipmentEvent.schema.indexes().forEach(([fields]) => expect(Object.keys(fields)[0]).toBe("tenantId"));
  });

  it("locks one active shipment per order", async () => {
    const order = new mongoose.Types.ObjectId();
    const first = await inA(() => Shipment.create(base({ order })));
    await expect(inA(() => Shipment.create(base({ order, invoice: "SL-2" })))).rejects.toMatchObject({ code: 11000 });
    await inA(() => Shipment.updateOne({ _id: first._id }, { $set: { status: "failed", active: false } }));
    await expect(inA(() => Shipment.create(base({ order, invoice: "SL-2" })))).resolves.toBeDefined();
  });

  it("scopes uniqueness per tenant", async () => {
    const order = new mongoose.Types.ObjectId();
    await inA(() => Shipment.create(base({ order, invoice: "PT-1" })));
    await expect(inB(() => Shipment.create(base({ order, invoice: "PT-1" })))).resolves.toBeDefined();
  });

  it("keeps (provider, invoice) unique even when the first is inactive", async () => {
    await inA(() => Shipment.create(base({ invoice: "SL-DUP", status: "failed", active: false })));
    await expect(inA(() => Shipment.create(base({ invoice: "SL-DUP" })))).rejects.toMatchObject({ code: 11000 });
  });

  it("allows many null consignment ids but not a repeated one", async () => {
    await inA(() => Shipment.create(base({ invoice: "N-1", consignmentId: null })));
    await inA(() => Shipment.create(base({ invoice: "N-2", consignmentId: null })));
    await inA(() => Shipment.create(base({ invoice: "C-1", consignmentId: "1424107" })));
    await expect(inA(() => Shipment.create(base({ invoice: "C-2", consignmentId: "1424107" })))).rejects.toMatchObject({ code: 11000 });
  });

  it("isActiveStatus is false only for failed and cancelled", () => {
    expect(Shipment.isActiveStatus("failed")).toBe(false);
    expect(Shipment.isActiveStatus("cancelled")).toBe(false);
    expect(Shipment.isActiveStatus("booked")).toBe(true);
  });

  it("validates limits, status and the recipient", async () => {
    const bad = [
      base({ codAmount: 1000000.01 }),
      base({ invoice: "x".repeat(101) }),
      base({ status: "shipped" }),
      base({ recipient: { name: "R", address: "A" } }),
    ];
    for (const doc of bad) await expect(new Shipment(doc).validate()).rejects.toBeDefined();
  });

  describe("R8 spike: transaction inside a tenant context", () => {
    const makeOrder = () => inA(() => Order.create({
      items: [{ name: "T", quantity: 1 }], totalAmount: 1, finalAmount: 1, paymentMethod: "cod",
      orderStatus: "Confirmed", shippingInfo: { fullName: "R", phone: "01712345678", address: "Dhaka" },
    }));

    it("commits Shipment, event and Order update together, stamped with the tenant", async () => {
      const order = await makeOrder();
      let shipmentId;
      await inA(() => inTransaction(async (session) => {
        const [s] = await Shipment.create([base({ order: order._id, invoice: "TX-1" })], { session });
        shipmentId = s._id;
        await ShipmentEvent.create([{ shipment: s._id, order: s.order, type: "booking", source: "dashboard", dedupeKey: "booking:booked" }], { session });
        await Order.updateOne({ _id: order._id }, { $set: { "courier.name": "steadfast" } }, { session });
      }));
      const [s, ev, o] = await runAsPlatform(() => Promise.all([
        Shipment.collection.findOne({ _id: shipmentId }),
        ShipmentEvent.collection.findOne({ shipment: shipmentId }),
        Order.collection.findOne({ _id: order._id }),
      ]));
      expect(String(s.tenantId)).toBe(String(A));
      expect(String(ev.tenantId)).toBe(String(A));
      expect(o.courier.name).toBe("steadfast");
    });

    it("aborts everything when the block throws", async () => {
      const marker = "TX-ABORT";
      await expect(inA(() => inTransaction(async (session) => {
        const [s] = await Shipment.create([base({ invoice: marker })], { session });
        await ShipmentEvent.create([{ shipment: s._id, order: s.order, type: "booking", source: "dashboard", dedupeKey: "k" }], { session });
        throw new Error("boom");
      }))).rejects.toThrow("boom");
      const [shipments, events] = await runAsPlatform(() => Promise.all([
        Shipment.collection.countDocuments({ invoice: marker }),
        ShipmentEvent.collection.countDocuments({ dedupeKey: "k" }),
      ]));
      expect(shipments).toBe(0);
      expect(events).toBe(0);
    });

    it("does not see or update another tenant's shipment, with or without a session", async () => {
      const s = await inA(() => Shipment.create(base({ invoice: "TX-SCOPE" })));
      await inB(async () => {
        expect(await Shipment.findOne({ _id: s._id })).toBeNull();
        await inTransaction(async (session) => {
          expect(await Shipment.findOne({ _id: s._id }).session(session)).toBeNull();
          const res = await Shipment.findOneAndUpdate({ _id: s._id }, { $set: { status: "booked" } }, { session });
          expect(res).toBeNull();
        });
      });
      const after = await runAsPlatform(() => Shipment.collection.findOne({ _id: s._id }));
      expect(after.status).toBe("booking");
    });
  });

  it("throws TenancyError in strict mode without a context", async () => {
    const prev = process.env.TENANCY_MODE;
    process.env.TENANCY_MODE = "strict";
    try {
      await expect(Shipment.find({})).rejects.toMatchObject({ name: "TenancyError" });
    } finally {
      if (prev === undefined) delete process.env.TENANCY_MODE; else process.env.TENANCY_MODE = prev;
    }
  });

  it("dedupes events per shipment", async () => {
    const [s1, s2] = await inA(async () => [
      await Shipment.create(base({ invoice: "EV-1" })),
      await Shipment.create(base({ invoice: "EV-2" })),
    ]);
    const ev = (shipment) => ({ shipment: shipment._id, order: shipment.order, type: "status", source: "poll", dedupeKey: "same" });
    await inA(() => ShipmentEvent.create(ev(s1)));
    await expect(inA(() => ShipmentEvent.create(ev(s1)))).rejects.toMatchObject({ code: 11000 });
    await expect(inA(() => ShipmentEvent.create(ev(s2)))).resolves.toBeDefined();
  });
});
