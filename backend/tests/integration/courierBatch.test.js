const mongoose = require("mongoose");
const { connectTestDb, disconnectTestDb } = require("../helpers/db");
const { runForTenant } = require("../../src/tenancy/context");
const CourierBatch = require("../../src/models/courierBatch.model");
const { ITEM_STATUSES, COUNT_OF, MAX_ORDERS } = CourierBatch;

const A = new mongoose.Types.ObjectId();
const B = new mongoose.Types.ObjectId();
const inA = (fn) => runForTenant(A, fn);
const inB = (fn) => runForTenant(B, fn);
const oid = () => new mongoose.Types.ObjectId();
const item = (extra = {}) => ({ order: oid(), chunk: 0, ...extra });
const batch = (items) => ({ provider: "steadfast", total: items.length, items });

describe("CourierBatch items", () => {
  beforeAll(async () => {
    await connectTestDb();
    await CourierBatch.init();
  });
  afterAll(disconnectTestDb);

  it("saves two items with defaults and counts.checking 0", async () => {
    const saved = await inA(() => CourierBatch.create(batch([item(), item()])));
    const found = await inA(() => CourierBatch.findById(saved._id).lean());
    expect(found.items).toHaveLength(2);
    for (const it of found.items) {
      expect(it).toMatchObject({ status: "pending", round: 0, shipment: null, retryOf: null, code: null, message: null, invoice: null });
    }
    expect(found.counts.checking).toBe(0);
    expect(found.round).toBe(0);
    expect(found.chunks).toBe(0);
  });

  it("rejects 501 items and an unknown item status", async () => {
    const many = Array.from({ length: MAX_ORDERS + 1 }, () => item());
    await expect(inA(() => CourierBatch.create(batch(many)))).rejects.toThrow("At most 500 orders per batch");
    await expect(inA(() => CourierBatch.create(batch([item({ status: "sent" })])))).rejects.toThrow(/status/);
  });

  it("keeps tenants apart", async () => {
    const saved = await inA(() => CourierBatch.create(batch([item()])));
    expect(await inB(() => CourierBatch.findById(saved._id))).toBeNull();
    expect(await inA(() => CourierBatch.findById(saved._id))).not.toBeNull();
  });

  it("maps every item status to a counter", () => {
    expect(COUNT_OF.sending).toBe("pending");
    for (const s of ITEM_STATUSES) expect(COUNT_OF).toHaveProperty(s);
    expect(Object.isFrozen(COUNT_OF)).toBe(true);
  });

  it("a guarded positional update changes one item once", async () => {
    const o1 = oid();
    const o2 = oid();
    const saved = await inA(() => CourierBatch.create(batch([item({ order: o1 }), item({ order: o2 })])));
    const guard = { _id: saved._id, items: { $elemMatch: { order: o1, status: "pending" } } };
    const set = { $set: { "items.$.status": "sending" } };
    const first = await inA(() => CourierBatch.updateOne(guard, set));
    expect(first.modifiedCount).toBe(1);
    const second = await inA(() => CourierBatch.updateOne(guard, set));
    expect(second.matchedCount).toBe(0);
    const found = await inA(() => CourierBatch.findById(saved._id).lean());
    expect(found.items.map((i) => i.status)).toEqual(["sending", "pending"]);
  });
});

describe("CourierBatch for Pathao", () => {
  const { useLogScan } = require("../helpers/pathaoLogScan");
  useLogScan();

  beforeAll(async () => {
    await connectTestDb();
    await CourierBatch.init();
  });
  afterAll(disconnectTestDb);

  it("a pathao batch with bulk options saves; options default to null", async () => {
    const options = { storeId: "130820", weightKg: 1.5, itemType: "document", deliverySpeed: "on_demand" };
    const saved = await inA(() => CourierBatch.create({ ...batch([item()]), provider: "pathao", options }));
    const found = await inA(() => CourierBatch.findById(saved._id).lean());
    expect(found.provider).toBe("pathao");
    expect(found.options).toEqual(options);
    const plain = await inA(() => CourierBatch.create(batch([item()])));
    expect((await inA(() => CourierBatch.findById(plain._id).lean())).options).toBeNull();
  });

  it("refuses an unknown provider and bad option enums", async () => {
    await expect(inA(() => CourierBatch.create({ ...batch([item()]), provider: "dhl" }))).rejects.toThrow(/provider/);
    await expect(inA(() => CourierBatch.create({ ...batch([item()]), provider: "pathao", options: { itemType: "box" } }))).rejects.toThrow(/itemType/);
    await expect(inA(() => CourierBatch.create({ ...batch([item()]), provider: "pathao", options: { deliverySpeed: "fast" } }))).rejects.toThrow(/deliverySpeed/);
  });
});
