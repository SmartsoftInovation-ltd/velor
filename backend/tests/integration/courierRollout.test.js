const mongoose = require("mongoose");
const { useIntegrationApp } = require("../setup/integration");
const { tenantFactory } = require("../factories");
const { testRedis } = require("../helpers/redis");
const settings = require("../../src/settings/settings.service");
const audit = require("../../src/service/audit.service");
const Order = require("../../src/models/order.model");
const Shipment = require("../../src/models/shipment.model");
const ShipmentEvent = require("../../src/models/shipmentEvent.model");
const Permission = require("../../src/models/permisson.model");
const Role = require("../../src/models/role.model");
const m022 = require("../../src/migrations/022-backfill-steadfast-shipments");
const m023 = require("../../src/migrations/023-courier-permission-grants");
const { runForTenant } = require("../../src/tenancy/context");
const { reconcileCheck, setCourierV2, rehearse } = require("../../src/service/couriers/courierRollout.service");
const { assertRehearsalTarget, parseArgs, validateFlagArgs } = require("../../src/scripts/courierRollout");
const { createStub } = require("../../scripts/steadfastStub");
const { courierQueue } = require("../../src/queues/courier.queue");
const { auditQueue } = require("../../src/queues/audit.queue");

const SHIP = { fullName: "Rahim Uddin", phone: "01712345678", address: "House 12, Dhanmondi, Dhaka" };

describe("courier rollout tooling", () => {
  useIntegrationApp();
  let A;
  const inA = (fn) => runForTenant(A._id, fn);

  afterAll(async () => {
    await Promise.allSettled([courierQueue.close(), auditQueue.close()]);
  });

  const rawOrder = async (over = {}) => {
    const doc = {
      _id: new mongoose.Types.ObjectId(),
      tenantId: A._id,
      invoiceId: `SL-${new mongoose.Types.ObjectId().toString().slice(-8)}`,
      orderStatus: "Shipped",
      paymentMethod: "cod",
      paymentStatus: "Pending",
      totalAmount: 1000,
      finalAmount: 1060,
      items: [],
      shippingInfo: { ...SHIP },
      createdAt: new Date("2026-01-01"),
      updatedAt: new Date("2026-01-02"),
      courier: { name: "Steadfast", trackingId: `TRK-${Math.random().toString(36).slice(2, 8)}`, status: "in_review", shipmentId: null },
      ...over,
    };
    await Order.collection.insertOne(doc);
    return doc;
  };
  let seq = 0;
  const rawShipment = async (order, over = {}) => {
    seq += 1;
    const doc = {
      tenantId: A._id, order: order._id, provider: "steadfast", invoice: `${order.invoiceId}-X${seq}`, attempt: 1,
      status: "booked", active: true, consignmentId: `CX${seq}`, trackingCode: `TX${seq}`,
      recipient: { name: "R", phone: "01712345678", address: "Dhaka" }, codAmount: 100, deliveryType: "home",
      source: "dashboard", createdAt: new Date(), updatedAt: new Date(), ...over,
    };
    await Shipment.collection.insertOne(doc);
    return doc;
  };

  beforeEach(async () => {
    A = await tenantFactory.create({ slug: "rolloutshop" });
    await Promise.all([Shipment.init(), ShipmentEvent.init()]);
  });
  afterEach(() => jest.restoreAllMocks());

  it("1. reconcileCheck counts the legacy import, and flags two live parcels but not a legitimate rebook", async () => {
    const withConsignment = (cid) => ({ courier: { name: "Steadfast", trackingId: `T${cid}`, status: "in_review", shipmentId: null, rawResponse: { consignment: { consignment_id: cid, status: "in_review" } } } });
    await rawOrder(withConsignment(1001));
    await rawOrder(withConsignment(1002));
    await rawOrder({ invoiceId: "" }); // skipped by 022 as noInvoice
    await rawOrder({ courier: { name: "Pathao", trackingId: "PTH-1", status: "pending", shipmentId: null } });
    await m022.up({ tenant: A });

    const first = await inA(() => reconcileCheck());
    expect(first).toMatchObject({
      legacyOrders: 3, legacyShipments: 2, backfillMatches: true, bookedWithoutConsignment: 0,
      ordersWithTwoActive: 0, ordersWithTwoLiveParcels: 0, duplicateConsignments: 0, ok: true,
    });

    // a v2 booking on a Steadfast order is no legacy order for the match
    const v2 = await rawOrder();
    await rawShipment(v2);
    expect((await inA(() => reconcileCheck())).backfillMatches).toBe(true);

    // an unimported eligible order breaks the match
    await rawOrder();
    expect(await inA(() => reconcileCheck())).toMatchObject({ backfillMatches: false, ok: false });
  });

  it("1d. an orphaned legacy shipment is reported but keeps ok; a real backfill gap fails", async () => {
    const withC = (cid) => ({ courier: { name: "Steadfast", trackingId: `T${cid}`, status: "in_review", shipmentId: null, rawResponse: { consignment: { consignment_id: cid } } } });
    const gone = await rawOrder(withC(2001));
    await rawOrder(withC(2002));
    await m022.up({ tenant: A });
    await Order.collection.deleteOne({ _id: gone._id });
    const r = await inA(() => reconcileCheck());
    expect(r).toMatchObject({ legacyOrders: 1, legacyShipments: 1, orphanLegacyShipments: 1, backfillMatches: true, ok: true });
    await rawOrder(withC(2003));
    expect(await inA(() => reconcileCheck())).toMatchObject({ backfillMatches: false, ok: false, orphanLegacyShipments: 1 });
  });

  it("5b. courier:flag arguments: exactly one tenant and one direction, never --all", () => {
    expect(validateFlagArgs(parseArgs(["--tenant", "x", "--on"]))).toMatchObject({ tenant: "x", on: true });
    expect(() => validateFlagArgs(parseArgs(["--tenant", "x", "--on", "--all"]))).toThrow(/never --all/);
    expect(() => validateFlagArgs(parseArgs(["--all", "--on"]))).toThrow(/never --all/);
    expect(() => validateFlagArgs(parseArgs(["--tenant", "x", "--on", "--off"]))).toThrow(/exactly one of/);
    expect(() => validateFlagArgs(parseArgs(["--tenant", "x"]))).toThrow(/exactly one of/);
    expect(() => validateFlagArgs(parseArgs(["--on"]))).toThrow(/Give --tenant/);
    expect(() => parseArgs(["--tenant", "a", "--tenant", "b"])).toThrow(/exactly one --tenant/);
    expect(() => parseArgs(["--tenant", "--on"])).toThrow(/exactly one --tenant/);
    expect(() => parseArgs(["--bogus"])).toThrow(/Unknown argument/);
  });

  it("1b. two live parcels on one order fail the check; a cancelled first attempt then a booked second does not", async () => {
    const two = await rawOrder();
    await rawShipment(two, { active: true, status: "in_transit", consignmentId: "L1" });
    await rawShipment(two, { active: false, status: "booked", consignmentId: "L2" });
    const bad = await inA(() => reconcileCheck());
    expect(bad.ordersWithTwoLiveParcels).toBe(1);
    expect(bad.ok).toBe(false);

    await Shipment.collection.deleteMany({ tenantId: A._id });
    const rebook = await rawOrder();
    await rawShipment(rebook, { active: false, status: "cancelled", consignmentId: "R1" });
    await rawShipment(rebook, { active: true, status: "booked", consignmentId: "R2" });
    await rawShipment(rebook, { active: false, status: "failed", consignmentId: null });
    const good = await inA(() => reconcileCheck());
    expect(good.ordersWithTwoLiveParcels).toBe(0);
    expect(good.ordersWithTwoActive).toBe(0);
  });

  it("1c. a booked parcel with no consignment is counted, a legacy one without raw is not; shared consignments are counted", async () => {
    const o1 = await rawOrder();
    await rawShipment(o1, { status: "booked", consignmentId: null });
    const o2 = await rawOrder();
    await rawShipment(o2, { status: "booked", consignmentId: null, source: "legacy" });
    const o3 = await rawOrder();
    await rawShipment(o3, { status: "booking", consignmentId: null });
    const o4 = await rawOrder();
    await rawShipment(o4, { consignmentId: "DUP" });
    const o5 = await rawOrder();
    // the unique index forbids this; written raw after dropping nothing: use a second provider-less trick
    await Shipment.collection.dropIndex("tenantId_1_provider_1_consignmentId_1").catch(() => {});
    await rawShipment(o5, { consignmentId: "DUP", active: true });
    const r = await inA(() => reconcileCheck());
    expect(r.bookedWithoutConsignment).toBe(1);
    expect(r.duplicateConsignments).toBe(1);
    expect(r.ok).toBe(false);
  });

  it("2. setCourierV2 writes the flag and an audit entry", async () => {
    const spy = jest.spyOn(audit, "logAudit").mockResolvedValue(undefined);
    const on = await setCourierV2(A._id, true);
    expect(on).toEqual({ tenantId: String(A._id), courierV2: true });
    settings.clearSettingsCache();
    expect((await settings.getSettings(A._id)).steadfast.courierV2).toBe(true);
    const off = await setCourierV2(A._id, false, { actor: "script:test" });
    expect(off.courierV2).toBe(false);
    settings.clearSettingsCache();
    expect((await settings.getSettings(A._id)).steadfast.courierV2).toBe(false);
    expect(spy).toHaveBeenCalledTimes(2);
    expect(spy).toHaveBeenLastCalledWith(expect.objectContaining({
      action: "UPDATE", entityType: "courier-settings", before: { courierV2: true }, after: { courierV2: false },
      user: expect.objectContaining({ name: "script:test" }),
    }));
  });

  it("3. 022.down removes only legacy shipments and unlinks only their orders", async () => {
    const legacy = await rawOrder({ courier: { name: "Steadfast", trackingId: "T-1", status: "in_review", shipmentId: null, rawResponse: { consignment: { consignment_id: 77 } } } });
    const v2 = await rawOrder();
    const v2Shipment = await rawShipment(v2);
    const v2Id = v2Shipment._id ?? (await Shipment.collection.findOne({ order: v2._id }))._id;
    await Order.collection.updateOne({ _id: v2._id }, { $set: { "courier.shipmentId": v2Id } });
    await m022.up({ tenant: A });
    expect(await Shipment.collection.countDocuments({ source: "legacy" })).toBe(1);

    const result = await m022.down({ tenant: A });
    expect(result).toEqual({ deletedShipments: 1, deletedEvents: 1, unlinkedOrders: 1 });
    expect(await Shipment.collection.countDocuments({ source: "legacy" })).toBe(0);
    expect(await Shipment.collection.countDocuments({ _id: v2Id })).toBe(1);
    const after = await Order.collection.findOne({ _id: legacy._id });
    expect(after.courier.shipmentId).toBeUndefined();
    expect(after.courier.consignmentId).toBeUndefined();
    expect(String((await Order.collection.findOne({ _id: v2._id })).courier.shipmentId)).toBe(String(v2Id));
    expect(await m022.down({ tenant: A })).toEqual({ deletedShipments: 0, deletedEvents: 0, unlinkedOrders: 0 });
  });

  it("3b. 023.down removes exactly the recorded actions, and up adds them again", async () => {
    const [delivery, ret] = await Promise.all(["courier-delivery", "courier-return"].map((slug) =>
      Permission.findOneAndUpdate({ slug }, { $setOnInsert: { permissionName: slug, slug, isActive: true } }, { upsert: true, new: true })));
    const role = await inA(() => Role.create({ name: "editor", permissions: [
      { permission: delivery._id, actions: ["view", "edit"] }, { permission: ret._id, actions: ["view", "edit", "add"] },
    ] }));
    const actions = async (p) => (await inA(() => Role.findById(role._id).lean())).permissions.find((e) => String(e.permission) === String(p._id)).actions;

    const result = await m023.up({ tenant: A });
    expect(await actions(delivery)).toEqual(["view", "edit", "add"]);
    expect(result.roles[0].added).toEqual(["courier-delivery:add"]);

    expect(await m023.down({ tenant: A, result })).toEqual({ roles: 1, users: 0 });
    expect(await actions(delivery)).toEqual(["view", "edit"]);
    expect(await actions(ret)).toEqual(["view", "edit", "add"]); // had it before: untouched

    const again = await m023.up({ tenant: A });
    expect(again.roles).toHaveLength(1);
    expect(await actions(delivery)).toEqual(["view", "edit", "add"]);
    expect(await m023.down({ tenant: A, result: { roles: [], users: [] } })).toEqual({ roles: 0, users: 0 });
  });

  describe("rehearsal", () => {
    let stub;
    let stubUrl;
    beforeAll(async () => {
      stub = createStub();
      const server = await stub.listen(0);
      stubUrl = `http://127.0.0.1:${server.address().port}/api/v1`;
    });
    afterAll(() => stub.close());

    it("4. runs every step and passes; a failing reverse stops with failedAt and no throw", async () => {
      jest.setTimeout(120000);
      const opts = { stubUrl, redis: testRedis() };
      const done = await rehearse(opts);
      expect(done.steps.map((s) => s.name)).toEqual([
        "seed", "snapshot", "migrate", "check", "flag-on", "legacy-data", "flag-off", "poll-off", "reverse", "cleanup",
      ]);
      expect(done.steps.filter((s) => !s.ok)).toEqual([]);
      expect(done.ok).toBe(true);
      expect(await mongoose.model("Tenant").countDocuments({ slug: "rehearsal-store" })).toBe(0);
      expect(await Order.collection.countDocuments({ "courier.name": "Steadfast" })).toBe(0);

      jest.spyOn(m022, "down").mockRejectedValue(new Error("boom"));
      const failed = await rehearse(opts);
      expect(failed.ok).toBe(false);
      expect(failed.failedAt).toBe("reverse");
      expect(failed.steps.find((s) => s.name === "reverse")).toMatchObject({ ok: false });
      expect(failed.steps.map((s) => s.name).slice(-1)).toEqual(["cleanup"]);
      expect(JSON.stringify(failed)).not.toContain("boom");
      expect(await mongoose.model("Tenant").countDocuments({ slug: "rehearsal-store" })).toBe(0);
    }, 120000);

    it("4b. refuses a database whose name is neither rehearsal nor test", async () => {
      const real = mongoose.connection.name;
      mongoose.connection.name = "velor";
      let result;
      try {
        result = await rehearse({ stubUrl, redis: testRedis() });
      } finally {
        mongoose.connection.name = real;
      }
      expect(result).toMatchObject({ ok: false, failedAt: "seed" });
      expect(await mongoose.model("Tenant").countDocuments({ slug: "rehearsal-store" })).toBe(0);
    });
  });

  it("5. the CLI guard refuses remote hosts and databases without rehearsal/test, and accepts the local rehearsal one", () => {
    const redis = "redis://127.0.0.1:6380/5";
    expect(() => assertRehearsalTarget({ mongoUri: "mongodb://db.example.com/velor_test", redisUrl: redis })).toThrow(/REFUSING/);
    expect(() => assertRehearsalTarget({ mongoUri: "mongodb://localhost/velor", redisUrl: redis })).toThrow(/REFUSING/);
    expect(() => assertRehearsalTarget({ mongoUri: "mongodb://127.0.0.1:27018/velor_rehearsal", redisUrl: "redis://cache.example.com:6379/5" })).toThrow(/REFUSING/);
    expect(() => assertRehearsalTarget({ mongoUri: "mongodb+srv://x.example.com/velor_rehearsal", redisUrl: redis })).toThrow(/REFUSING/);
    expect(() => assertRehearsalTarget({ mongoUri: "", redisUrl: redis })).toThrow(/REFUSING/);
    expect(() => assertRehearsalTarget({ mongoUri: "mongodb://127.0.0.1:27018/velor_rehearsal", redisUrl: "not a url" })).toThrow(/REFUSING/);
    expect(assertRehearsalTarget({ mongoUri: "mongodb://127.0.0.1:27018/velor_rehearsal", redisUrl: redis })).toMatchObject({ dbName: "velor_rehearsal" });
    expect(assertRehearsalTarget({ mongoUri: "mongodb://localhost:27017/velor_test", redisUrl: redis }).dbName).toBe("velor_test");
  });
});
