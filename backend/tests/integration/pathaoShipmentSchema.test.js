const mongoose = require("mongoose");
const nock = require("nock");
const { connectTestDb, disconnectTestDb } = require("../helpers/db");
const { useLogScan } = require("../helpers/pathaoLogScan");

// Only the shipments collection is this migration's business; narrow the walk (as 021's test does)
jest.mock("../../src/migrations/models", () => {
  const actual = jest.requireActual("../../src/migrations/models");
  return { ...actual, tenantModels: () => actual.tenantModels().filter((M) => M.collection.collectionName === "shipments") };
});

mongoose.set("autoIndex", false);
const migration = require("../../src/migrations/027-pathao-shipment-indexes");
const Shipment = require("../../src/models/shipment.model");
const { runForTenant } = require("../../src/tenancy/context");

nock.disableNetConnect();
nock.enableNetConnect(/127\.0\.0\.1|localhost/);
useLogScan();

const base = (over = {}) => ({
  order: new mongoose.Types.ObjectId(),
  provider: "pathao",
  invoice: `INV-${new mongoose.Types.ObjectId()}`,
  recipient: { name: "Rahim Uddin", phone: "01712345678", address: "House 12, Dhaka" },
  codAmount: 1060,
  ...over,
});

const pathaoFields = {
  storeId: "123456",
  destination: { cityId: 1, zoneId: 2, areaId: 3, cityName: "Dhaka", zoneName: "Mirpur", areaName: "Mirpur 10", source: "staff" },
  weightKg: 0.5,
  itemType: "parcel",
  deliverySpeed: "normal",
  itemQuantity: 2,
  quote: { finalPrice: 80, codPercentage: 0.01, planId: 5, at: new Date() },
  payment: { invoiceId: "PI-1", paidAt: new Date() },
  flags: { deliveryFailed: false, exchange: true, awaitsReturn: false },
  awaitingWebhookUntil: new Date(),
  statusRank: 3,
  returnProgress: { stage: "in_transit", returnConsignmentId: "RC1", returnType: "full", reason: "x", providerStatus: "Return", at: new Date() },
};

describe("Shipment schema for Pathao", () => {
  const tenantId = new mongoose.Types.ObjectId();
  beforeAll(connectTestDb);
  afterAll(async () => {
    await disconnectTestDb();
    mongoose.set("autoIndex", true);
  });

  it("saves a pathao shipment with every new field", async () => {
    const doc = await runForTenant(tenantId, () => Shipment.create(base(pathaoFields)));
    const found = await runForTenant(tenantId, () => Shipment.findById(doc._id).lean());
    expect(found.provider).toBe("pathao");
    expect(found.storeId).toBe("123456");
    expect(found.destination).toMatchObject({ cityId: 1, zoneId: 2, areaId: 3, areaName: "Mirpur 10", source: "staff" });
    expect(found).toMatchObject({ weightKg: 0.5, itemType: "parcel", deliverySpeed: "normal", itemQuantity: 2, statusRank: 3 });
    expect(found.quote.finalPrice).toBe(80);
    expect(found.payment.invoiceId).toBe("PI-1");
    expect(found.flags).toEqual({ deliveryFailed: false, exchange: true, awaitsReturn: false });
    expect(found.awaitingWebhookUntil).toBeInstanceOf(Date);
    expect(found.returnProgress).toMatchObject({ stage: "in_transit", returnConsignmentId: "RC1", returnType: "full", reason: "x" });
  });

  it("leaves the new fields unset on a steadfast shipment", async () => {
    const doc = await runForTenant(tenantId, () => Shipment.create(base({ provider: "steadfast" })));
    const found = await runForTenant(tenantId, () => Shipment.findById(doc._id).lean());
    for (const k of ["storeId", "destination", "weightKg", "itemType", "deliverySpeed", "itemQuantity", "quote", "payment", "flags", "awaitingWebhookUntil", "statusRank"]) {
      expect(found[k] == null).toBe(true);
    }
    expect(found.returnProgress ?? null).toBeNull();
  });

  it.each([
    ["provider", { provider: "redx" }],
    ["itemType", { itemType: "box" }],
    ["deliverySpeed", { deliverySpeed: "fast" }],
    ["itemQuantity", { itemQuantity: 0 }],
    ["destination.source", { destination: { source: "guess" } }],
    ["returnProgress.stage", { returnProgress: { stage: "lost" } }],
  ])("rejects a bad %s", async (path, over) => {
    const err = await new Shipment(base(over)).validate().then(() => null, (e) => e);
    expect(err).not.toBeNull();
    expect(err.errors[path] || err.errors[Object.keys(err.errors)[0]]).toBeDefined();
  });

  describe("migration 027-pathao-shipment-indexes", () => {
    const find = async (name) => (await mongoose.connection.db.collection("shipments").indexes()).find((i) => i.name === name);

    it("creates both indexes tenant-prefixed with the exact partial filters", async () => {
      const result = await migration.up();
      expect(result.shipments.length).toBeGreaterThan(0);
      const match = await find("tenantId_1_provider_1_storeId_1_invoice_1_status_1");
      expect(match.key).toEqual({ tenantId: 1, provider: 1, storeId: 1, invoice: 1, status: 1 });
      expect(match.partialFilterExpression).toEqual({ status: { $in: ["booking", "unknown_booking"] } });
      expect(match.sparse).toBeUndefined();
      const due = await find("tenantId_1_awaitingWebhookUntil_1");
      expect(due.key).toEqual({ tenantId: 1, awaitingWebhookUntil: 1 });
      expect(due.partialFilterExpression).toEqual({ awaitingWebhookUntil: { $type: "date" } });
      expect(due.sparse).toBeUndefined();
    });

    it("is a no-op on a second run", async () => {
      const before = (await mongoose.connection.db.collection("shipments").indexes()).length;
      const first = await migration.up();
      const second = await migration.up();
      expect(second.shipments).toEqual(first.shipments);
      expect((await mongoose.connection.db.collection("shipments").indexes()).length).toBe(before);
    });
  });
});
