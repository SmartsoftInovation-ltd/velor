const mongoose = require("mongoose");
const { useIntegrationApp } = require("../setup/integration");
const { tenantFactory } = require("../factories");
const settings = require("../../src/settings/settings.service");
const migration = require("../../src/migrations/025-repair-legacy-shipments");
const Order = require("../../src/models/order.model");
const Shipment = require("../../src/models/shipment.model");
const ShipmentEvent = require("../../src/models/shipmentEvent.model");
const CourierReturn = require("../../src/models/courierReturn.model");
const TenantSettings = require("../../src/models/platform/tenantSettings.model");
const { runForTenant } = require("../../src/tenancy/context");
const { keyFingerprint } = require("../../src/service/couriers/courierPauseStore");
const { listReturns } = require("../../src/service/couriers/courierReturn.service");

const SHIP = { fullName: "Rahim Uddin", phone: "01712345678", address: "House 12, Dhanmondi, Dhaka" };
// The old 022 ran on IMPORTED; the old first poll stamped finalAt = FIRST_POLL (N4)
const IMPORTED = new Date("2026-05-01T00:00:00Z");
const FIRST_POLL = new Date("2026-05-01T00:10:00Z");
const NOW = new Date("2026-06-01T00:00:00Z");

describe("migration 025-repair-legacy-shipments", () => {
  useIntegrationApp();
  let A;
  let B;
  const inT = (t, fn) => runForTenant(t._id, fn);
  const run = (tenant = A, now = NOW) => migration.up({ tenant, now });

  // An order as the old courier screen left it, written raw
  const rawOrder = async (tenant, over = {}) => {
    const doc = {
      _id: new mongoose.Types.ObjectId(),
      tenantId: tenant._id,
      invoiceId: `SL-${new mongoose.Types.ObjectId().toString().slice(-8)}`,
      orderStatus: "Courier",
      paymentMethod: "cod",
      paymentStatus: "Pending",
      totalAmount: 1000,
      finalAmount: 1060,
      items: [],
      shippingInfo: { ...SHIP },
      createdAt: new Date("2026-03-01T06:00:00Z"),
      updatedAt: new Date("2026-03-06T06:00:00Z"),
      courier: { name: "Steadfast", trackingId: `T-${Math.random().toString(36).slice(2, 8)}`, status: "cancelled", updatedAt: new Date("2026-03-05T06:00:00Z") },
      ...over,
    };
    await Order.collection.insertOne(doc);
    return doc;
  };

  // A Shipment the OLD 022 wrote: createdAt = migration time, no importedFinal, plus its import event
  const oldImport = async (tenant, order, over = {}) => {
    const _id = new mongoose.Types.ObjectId();
    const doc = {
      _id,
      tenantId: tenant._id,
      order: order._id,
      provider: "steadfast",
      invoice: order.invoiceId,
      attempt: 1,
      status: "cancelled",
      active: false,
      providerStatus: "cancelled",
      consignmentId: null,
      trackingCode: order.courier.trackingId,
      recipient: { name: "X", phone: "01700000000", address: "Y" },
      codAmount: 1060,
      deliveryType: "home",
      source: "legacy",
      bookedAt: new Date("2026-03-01T07:00:00Z"),
      returnReceivedAt: null,
      returnProgress: { providerStatus: "cancelled_return_received", at: FIRST_POLL },
      sync: { nextPollAt: null, lastPolledAt: FIRST_POLL, finalAt: FIRST_POLL },
      createdAt: IMPORTED,
      updatedAt: FIRST_POLL,
      ...over,
    };
    await Shipment.collection.insertOne(doc);
    await Order.collection.updateOne({ _id: order._id }, { $set: { "courier.shipmentId": _id } });
    await inT(tenant, () => ShipmentEvent.create({
      shipment: _id, order: order._id, type: "note", source: "system", text: "Imported from the old courier screen", occurredAt: IMPORTED, dedupeKey: "legacy-import",
    }));
    return doc;
  };
  const shipOf = (tenant, id) => inT(tenant, () => Shipment.findById(id).lean());

  beforeEach(async () => {
    A = await tenantFactory.create({ slug: "repairshop" });
    B = await tenantFactory.create({ slug: "othershop" });
    await Promise.all([Shipment.init(), ShipmentEvent.init()]);
  });

  it("2. N4: an old-022 cancelled parcel gets importedFinal, the order's createdAt and the order's courier time, and leaves To receive", async () => {
    const order = await rawOrder(A);
    const s = await oldImport(A, order);
    const before = await inT(A, () => listReturns({ tab: "to-receive" }));
    expect(before.items.map((i) => String(i.shipment._id))).toEqual([String(s._id)]);

    const result = await run();
    expect(result).toMatchObject({ checked: 1, markedImported: 1, createdAtFixed: 1, keyHash: "none" });
    const after = await shipOf(A, s._id);
    expect(after.importedFinal).toBe(true);
    expect(after.createdAt).toEqual(new Date("2026-03-01T06:00:00Z"));
    expect(after.sync.finalAt).toEqual(new Date("2026-03-05T06:00:00Z"));
    // timestamps false: the repair does not look like a fresh change
    expect(after.updatedAt).toEqual(FIRST_POLL);
    // The originals are listed for `down`
    expect(result.shipments).toEqual([{ id: String(s._id), createdAt: IMPORTED, finalAt: FIRST_POLL }]);
    expect(result.down).toMatch(/importedFinal/);

    const { items, counts } = await inT(A, () => listReturns({ tab: "to-receive" }));
    expect(items).toEqual([]);
    expect(counts["to-receive"]).toBe(0);
  });

  it("2b. finalAt falls back to the booking date when the order's courier time was moved by the switch, and a finalAt before the import is kept", async () => {
    // The old first poll overwrote the order's courier time: it is after the import, so it is not a legacy date
    const moved = await rawOrder(A, { courier: { name: "Steadfast", trackingId: "T-MV", status: "cancelled", updatedAt: FIRST_POLL } });
    const sMoved = await oldImport(A, moved);
    const kept = await rawOrder(A);
    const sKept = await oldImport(A, kept, { sync: { nextPollAt: null, lastPolledAt: FIRST_POLL, finalAt: new Date("2026-03-04T00:00:00Z") } });
    // A finalAt never set: the order's courier time
    const unset = await rawOrder(A, { createdAt: new Date("2026-02-01T00:00:00Z") });
    const sUnset = await oldImport(A, unset, { createdAt: new Date("2026-02-01T00:00:00Z"), sync: { nextPollAt: NOW, finalAt: null } });

    const result = await run();
    expect(result).toMatchObject({ checked: 3, markedImported: 3, createdAtFixed: 2 });
    expect((await shipOf(A, sMoved._id)).sync.finalAt).toEqual(new Date("2026-03-01T07:00:00Z"));
    expect((await shipOf(A, sMoved._id)).createdAt).toEqual(new Date("2026-03-01T06:00:00Z"));
    expect((await shipOf(A, sKept._id)).createdAt).toEqual(new Date("2026-03-01T06:00:00Z"));
    expect((await shipOf(A, sKept._id)).sync.finalAt).toEqual(new Date("2026-03-04T00:00:00Z"));
    const u = await shipOf(A, sUnset._id);
    expect(u.sync.finalAt).toEqual(new Date("2026-03-05T06:00:00Z"));
    expect(u.createdAt).toEqual(new Date("2026-02-01T00:00:00Z"));
    expect(u.importedFinal).toBe(true);
  });

  it("3. leaves alone a parcel that turned final by a poll after import, one with a CourierReturn row, a non-legacy one, a received one and a moving one", async () => {
    const late = await rawOrder(A, { courier: { name: "Steadfast", trackingId: "T-LT", status: "in_review", updatedAt: new Date("2026-03-05T06:00:00Z") } });
    const sLate = await oldImport(A, late, { status: "delivered", providerStatus: "delivered", returnProgress: null });
    await inT(A, () => ShipmentEvent.create({
      shipment: sLate._id, order: late._id, type: "status", source: "poll", status: "delivered", providerStatus: "delivered",
      occurredAt: new Date("2026-05-10T00:00:00Z"), dedupeKey: "status:delivered:2026-05-10T00:00:00.000Z",
    }));
    // A webhook-triggered sync writes its status event as source "webhook": also post-switch
    const hooked = await rawOrder(A);
    const sHooked = await oldImport(A, hooked);
    await inT(A, () => ShipmentEvent.create({
      shipment: sHooked._id, order: hooked._id, type: "status", source: "webhook", status: "cancelled", providerStatus: "cancelled",
      occurredAt: new Date("2026-05-11T00:00:00Z"), dedupeKey: "status:cancelled:2026-05-11T00:00:00.000Z",
    }));
    const restocked = await rawOrder(A);
    const sRestocked = await oldImport(A, restocked);
    await inT(A, () => CourierReturn.create({ orderId: restocked._id, receivedQuantity: 1, courierName: "Steadfast" }));
    const v2 = await rawOrder(A);
    const sV2 = await oldImport(A, v2, { source: "dashboard" });
    const received = await rawOrder(A);
    const sReceived = await oldImport(A, received, { returnReceivedAt: new Date("2026-05-20T00:00:00Z") });
    const moving = await rawOrder(A);
    const sMoving = await oldImport(A, moving, { status: "in_transit", active: true });

    const result = await run();
    expect(result).toMatchObject({ checked: 3, markedImported: 0, createdAtFixed: 0, shipments: [] });
    for (const s of [sLate, sHooked, sRestocked, sV2, sReceived, sMoving]) {
      const now = await shipOf(A, s._id);
      expect(now.importedFinal ?? false).toBe(false);
      expect(now.createdAt).toEqual(IMPORTED);
      expect(now.sync.finalAt).toEqual(FIRST_POLL);
    }
  });

  describe("keyHash backfill", () => {
    const KEY = "test-api-key";
    let spies;
    const logged = [];
    beforeEach(() => {
      logged.length = 0;
      spies = ["log", "warn", "error", "info", "debug"].map((m) => jest.spyOn(console, m).mockImplementation((...a) => logged.push(a.map(String).join(" "))));
    });
    afterEach(() => spies.forEach((s) => s.mockRestore()));

    // A store connected before R7 derived the hash: the key is saved, the hash is not
    const connectWithoutHash = async (tenant, apiKey = KEY) => {
      await settings.updateSection(tenant._id, "steadfast", { enabled: true, apiKey, secretKey: "test-secret-key" });
      await TenantSettings.updateOne({ tenantId: tenant._id }, { $unset: { "data.steadfast.keyHash": "" } });
      settings.clearSettingsCache();
    };
    const storedHash = async (t) => (await TenantSettings.findOne({ tenantId: t._id }).lean())?.data?.steadfast?.keyHash;

    it("4. stamps keyFingerprint(apiKey) on a connected store, kept out of the masked view", async () => {
      await connectWithoutHash(A);
      const result = await run();
      expect(result.keyHash).toBe("stamped");
      expect(await storedHash(A)).toBe(keyFingerprint(KEY));
      expect(await storedHash(A)).toMatch(/^[0-9a-f]{16}$/);
      settings.clearSettingsCache();
      expect(Object.keys((await settings.getMaskedSettings(A._id)).steadfast)).not.toContain("keyHash");
      expect((await settings.getSettings(A._id)).steadfast).toMatchObject({ enabled: true, apiKey: KEY, secretKey: "test-secret-key" });
      const text = JSON.stringify(result) + logged.join("\n");
      expect(text).not.toContain(KEY);
      expect(text).not.toContain(keyFingerprint(KEY));
    });

    it("4b. two stores on one key: the second reports duplicate, both keep their settings, nothing logs the key", async () => {
      await connectWithoutHash(A);
      await connectWithoutHash(B);
      expect((await run(A)).keyHash).toBe("stamped");
      const second = await run(B);
      expect(second.keyHash).toBe("duplicate");
      // Reported only: the hash is still stamped and nothing is refused
      expect(await storedHash(B)).toBe(keyFingerprint(KEY));
      settings.clearSettingsCache();
      for (const t of [A, B]) {
        expect((await settings.getSettings(t._id)).steadfast).toMatchObject({ enabled: true, apiKey: KEY, secretKey: "test-secret-key" });
      }
      const text = JSON.stringify(second) + logged.join("\n");
      expect(text).not.toContain(KEY);
      expect(text).not.toContain(keyFingerprint(KEY));
    });

    it("4d. I2: an enabled store whose secretKey cannot be read still gets its hash, and the shipment repair still runs", async () => {
      await connectWithoutHash(A);
      // The secret was encrypted under a settings key that is gone: it reads as null
      await TenantSettings.updateOne({ tenantId: A._id }, { $set: { "data.steadfast.secretKey": { ciphertext: "AAAA", iv: "BBBB", authTag: "CCCC", keyVersion: 99 } } });
      settings.clearSettingsCache();
      const s = await oldImport(A, await rawOrder(A));
      const versionBefore = await settings.getSettingsVersion(A._id);
      const published = [];
      settings.setSettingsPublisher(async (m) => published.push(m));
      try {
        const result = await run();
        expect(result).toMatchObject({ markedImported: 1, keyHash: "stamped" });
      } finally {
        settings.setSettingsPublisher(async () => {});
      }
      expect(await storedHash(A)).toBe(keyFingerprint(KEY));
      expect((await shipOf(A, s._id)).importedFinal).toBe(true);
      // Same bookkeeping as updateSection: version bump, cache invalidated, publish of the new version
      const versionAfter = await settings.getSettingsVersion(A._id);
      expect(versionAfter).toBe(versionBefore + 1);
      expect(published).toEqual([JSON.stringify({ tenantId: String(A._id), version: versionAfter })]);
      const text = published.join("\n") + logged.join("\n");
      expect(text).not.toContain(KEY);
      expect(text).not.toContain(keyFingerprint(KEY));
    });

    it("4e. two stores already holding one hash are reported as duplicate, not present", async () => {
      await connectWithoutHash(A);
      await connectWithoutHash(B);
      await run(A);
      await run(B);
      expect((await run(B)).keyHash).toBe("duplicate");
    });

    it("4c. a store with no key reports none and gets no hash", async () => {
      expect((await run(A)).keyHash).toBe("none");
      expect(await storedHash(A)).toBeUndefined();
    });

    it("5. a re-run marks nothing and finds the hash present; running for A changes nothing in B", async () => {
      await connectWithoutHash(A);
      await connectWithoutHash(B, "test-api-key-b");
      const sA = await oldImport(A, await rawOrder(A));
      const sB = await oldImport(B, await rawOrder(B));

      const first = await run(A);
      expect(first).toMatchObject({ markedImported: 1, keyHash: "stamped" });
      expect(typeof first.down).toBe("string");
      const again = await run(A);
      expect(again).toMatchObject({ checked: 0, markedImported: 0, createdAtFixed: 0, keyHash: "present", shipments: [] });
      expect(typeof again.down).toBe("string");
      expect((await shipOf(A, sA._id)).importedFinal).toBe(true);

      // B untouched by A's runs
      const b = await shipOf(B, sB._id);
      expect(b.importedFinal ?? false).toBe(false);
      expect(b.createdAt).toEqual(IMPORTED);
      expect(await storedHash(B)).toBeUndefined();
      expect((await run(B))).toMatchObject({ markedImported: 1, keyHash: "stamped" });
    });
  });

  it("2c. a parcel with no import event (a half-done old import) or whose order is gone: marked, with only a missing finalAt filled", async () => {
    const order = await rawOrder(A);
    const sNoEvent = await oldImport(A, order);
    await inT(A, () => ShipmentEvent.deleteMany({ shipment: sNoEvent._id }));
    const gone = await rawOrder(A);
    const sGone = await oldImport(A, gone, { sync: { nextPollAt: NOW, finalAt: null } });
    await Order.collection.deleteOne({ _id: gone._id });
    // A poll status event with no import event to compare with: treated as a post-switch final
    const polled = await rawOrder(A);
    const sPolled = await oldImport(A, polled);
    await inT(A, () => ShipmentEvent.deleteMany({ shipment: sPolled._id }));
    await inT(A, () => ShipmentEvent.create({
      shipment: sPolled._id, order: polled._id, type: "status", source: "poll", status: "cancelled", providerStatus: "cancelled",
      occurredAt: FIRST_POLL, dedupeKey: "status:cancelled:x",
    }));

    const result = await run();
    expect(result).toMatchObject({ checked: 3, markedImported: 2, createdAtFixed: 1 });
    const n = await shipOf(A, sNoEvent._id);
    expect(n.importedFinal).toBe(true);
    expect(n.createdAt).toEqual(new Date("2026-03-01T06:00:00Z"));
    // No import time to judge it by: an existing finalAt is kept
    expect(n.sync.finalAt).toEqual(FIRST_POLL);
    const g = await shipOf(A, sGone._id);
    expect(g.importedFinal).toBe(true);
    expect(g.createdAt).toEqual(IMPORTED);
    expect(g.sync.finalAt).toEqual(new Date("2026-03-01T07:00:00Z"));
    expect((await shipOf(A, sPolled._id)).importedFinal ?? false).toBe(false);
  });

  it("2d. F9 order: with no booking date, finalAt falls back to the order's createdAt, fixed before legacyFinalAt runs; a future order date is not copied", async () => {
    const order = await rawOrder(A, { courier: { name: "Steadfast", trackingId: "T-NB", status: "cancelled", updatedAt: FIRST_POLL } });
    const s = await oldImport(A, order, { bookedAt: null });
    const future = await rawOrder(A, { createdAt: new Date("2027-01-01T00:00:00Z") });
    const sFuture = await oldImport(A, future);
    await run();
    const after = await shipOf(A, s._id);
    expect(after.createdAt).toEqual(new Date("2026-03-01T06:00:00Z"));
    expect(after.sync.finalAt).toEqual(new Date("2026-03-01T06:00:00Z"));
    const f = await shipOf(A, sFuture._id);
    expect(f.importedFinal).toBe(true);
    expect(f.createdAt).toEqual(IMPORTED);
  });

  it("caps the listed originals at 5,000 and runs with its default clock", async () => {
    expect(migration.MAX_LISTED).toBe(5000);
    const order = await rawOrder(A);
    await oldImport(A, order);
    const result = await migration.up({ tenant: A });
    expect(result.markedImported).toBe(1);
  });
});
