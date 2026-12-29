const mongoose = require("mongoose");
const { connectTestDb, disconnectTestDb } = require("../helpers/db");

// The migration walks every tenant model, hundreds of sequential createIndex calls on the shared
// in-memory replica set; under load that alone passed the 30 s test timeout. Only the courier
// collections are this migration's business (and the only ones asserted below), so the walk is
// narrowed to the models that own them. jest.mock is hoisted above the requires.
jest.mock("../../src/migrations/models", () => {
  const actual = jest.requireActual("../../src/migrations/models");
  const COURIER = ["shipments", "shipmentevents", "courierbatches", "courierapilogs", "courierwebhookevents",
    "courierpayouts", "courierintegrationstates", "orders", "courierreturns"];
  return { ...actual, tenantModels: () => actual.tenantModels().filter((M) => COURIER.includes(M.collection.collectionName)) };
});

// autoIndex off before the models load, as in production: the migration builds the indexes
mongoose.set("autoIndex", false);
const migration = require("../../src/migrations/021-courier-indexes");
const Shipment = require("../../src/models/shipment.model");
const Order = require("../../src/models/order.model");
const { runForTenant } = require("../../src/tenancy/context");

const stagesOf = (plan) => {
  const out = [];
  const walk = (node) => {
    if (!node) return;
    out.push(node);
    walk(node.inputStage);
    (node.inputStages || []).forEach(walk);
    walk(node.queryPlan);
  };
  walk(plan.queryPlanner.winningPlan);
  return out;
};

// sizecharts and returnpolicies declare a same-named index twice with different options. That
// conflict exists today, outside the courier collections, so only courier conflicts count here.
const courierConflicts = (result) =>
  result.conflicts.filter((c) => migration.COURIER_COLLECTIONS.includes(c.collection));

const indexNames = async (name) =>
  (await mongoose.connection.db.collection(name).indexes()).map((i) => i.name);

describe("migration 021-courier-indexes", () => {
  const tenantId = new mongoose.Types.ObjectId();
  let first;

  beforeAll(async () => {
    await connectTestDb();
  });
  // The cases after the build read its result; a test that timed out must not leave them undefined
  const built = async () => {
    if (!first) first = await migration.up();
    return first;
  };
  afterAll(async () => {
    await disconnectTestDb();
    mongoose.set("autoIndex", true);
  });

  it("starts with no courier indexes", async () => {
    const existing = await mongoose.connection.db.listCollections({ name: "shipments" }).toArray();
    const names = existing.length ? await indexNames("shipments") : ["_id_"];
    expect(names).toEqual(["_id_"]);
  });

  it("builds every declared index without conflicts", async () => {
    await built();
    expect(courierConflicts(first)).toEqual([]);

    const shipments = await indexNames("shipments");
    expect(shipments).toHaveLength(18); // 16 declared (14 + 2 Pathao) + _id_ + the plugin's tenantId_1
    expect(shipments).toEqual(expect.arrayContaining(["_id_", "tenantId_1", "tenantId_1_sync.nextPollAt_1", "poll_cancelled", "tenantId_1_bookedAt_-1", "tenantId_1_sync.finalAt_-1"]));

    const logs = await mongoose.connection.db.collection("courierapilogs").indexes();
    expect(logs.some((i) => i.expireAfterSeconds != null && i.key.createdAt === 1)).toBe(true);
    expect(await indexNames("orders")).toContain("tenantId_1_invoiceId_1");
    const returns = await mongoose.connection.db.collection("courierreturns").indexes();
    expect(returns.some((i) => i.unique && i.partialFilterExpression)).toBe(true);
  });

  it("lists only courier collections in result.courier", async () => {
    await built();
    expect(first.courier.length).toBeGreaterThan(0);
    for (const name of first.courier) {
      expect(migration.COURIER_COLLECTIONS).toContain(name.split(".")[0]);
    }
  });

  it("is idempotent: a second run reports no conflicts and adds no indexes", async () => {
    await built();
    const before = {};
    for (const c of migration.COURIER_COLLECTIONS) before[c] = (await indexNames(c)).length;

    const second = await migration.up();
    expect(courierConflicts(second)).toEqual([]);
    expect(second.conflicts).toEqual(first.conflicts);
    for (const c of migration.COURIER_COLLECTIONS) {
      expect((await indexNames(c)).length).toBe(before[c]);
    }
  });

  describe("hot queries use the indexes", () => {
    const orderIds = [];

    beforeAll(async () => {
      await runForTenant(tenantId, async () => {
        for (let i = 1; i <= 3; i++) {
          const order = await Order.create({
            items: [{ name: "T-Shirt", quantity: 2, size: "L" }],
            totalAmount: 1000,
            finalAmount: 1060,
            paymentMethod: "cod",
            orderStatus: "Confirmed",
            invoiceId: i === 1 ? "SL-1A2B3C4D" : `SL-0000000${i}`,
            shippingInfo: { fullName: "Rahim Uddin", phone: "+880 1712-345678", address: "House 12, Dhaka", note: "x" },
          });
          orderIds.push(order._id);
          await Shipment.create({
            order: order._id,
            provider: "steadfast",
            invoice: `INV-${i}`,
            recipient: { name: "Rahim Uddin", phone: "01712345678", address: "House 12, Dhaka" },
            codAmount: 1060,
            sync: { nextPollAt: new Date(Date.now() - 1000) },
          });
        }
      });
    });

    const indexNamesIn = (plan) =>
      stagesOf(plan)
        .filter((s) => s.stage === "IXSCAN")
        .map((s) => s.indexName);

    it("polls due shipments through the nextPollAt index", async () => {
      const plan = await runForTenant(tenantId, () =>
        Shipment.find({ active: true, "sync.nextPollAt": { $lte: new Date() } }).explain("queryPlanner"),
      );
      expect(indexNamesIn(plan).some((n) => n.includes("sync.nextPollAt"))).toBe(true);
    });

    it("finds an order's active shipment through the order index", async () => {
      const plan = await runForTenant(tenantId, () =>
        Shipment.findOne({ order: orderIds[0], active: true }).explain("queryPlanner"),
      );
      expect(indexNamesIn(plan).some((n) => n.includes("order"))).toBe(true);
    });

    it("finds an order by invoice through tenantId_1_invoiceId_1", async () => {
      const plan = await runForTenant(tenantId, () =>
        Order.findOne({ invoiceId: "SL-1A2B3C4D" }).explain("queryPlanner"),
      );
      expect(indexNamesIn(plan)).toContain("tenantId_1_invoiceId_1");
    });
  });
});
