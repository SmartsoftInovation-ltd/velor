// Branch coverage for the pure edges of shipmentSync.service: slot taking, actor shaping, the
// duplicate-key reading of a replayed insert, and applyProviderStatus guards. No Steadfast call.
jest.mock("../../src/config/redis.config", () => require("../mocks/redisCache"));
// The automatic order status reads tenant settings (a database); it has its own suite
jest.mock("../../src/service/couriers/courierOrderStatus", () => ({ applyAutoStatus: jest.fn().mockResolvedValue({ result: "off" }) }));

const Shipment = require("../../src/models/shipment.model");
const ShipmentEvent = require("../../src/models/shipmentEvent.model");
const Order = require("../../src/models/order.model");
const shipmentService = require("../../src/service/couriers/shipment.service");
const sync = require("../../src/service/couriers/shipmentSync.service");

const lean = (value) => ({ lean: () => Promise.resolve(value) });
const mongoose = require("mongoose");

const SHIP = { _id: new mongoose.Types.ObjectId(), order: new mongoose.Types.ObjectId(), status: "booked", providerStatus: null };

afterEach(() => jest.restoreAllMocks());

describe("takeSlot", () => {
  it("takes the slot when SET NX answers OK", async () => {
    const redis = { set: jest.fn().mockResolvedValue("OK") };
    await expect(sync.takeSlot("k", { redis })).resolves.toEqual({ ok: true });
  });

  it("answers the remaining wait, and 0 when Redis reports no usable ttl", async () => {
    const now = () => 1000;
    const held = { set: jest.fn().mockResolvedValue(null), pttl: jest.fn().mockResolvedValue(5000) };
    expect((await sync.takeSlot("k", { redis: held, now })).retryAt.getTime()).toBe(6000);
    const odd = { set: jest.fn().mockResolvedValue(null), pttl: jest.fn().mockResolvedValue("nope") };
    expect((await sync.takeSlot("k", { redis: odd, now })).retryAt.getTime()).toBe(1000);
    const gone = { set: jest.fn().mockResolvedValue(null), pttl: jest.fn().mockResolvedValue(-2) };
    expect((await sync.takeSlot("k", { redis: gone, now })).retryAt.getTime()).toBe(1000);
  });

  it("uses the clock when no now is given", async () => {
    const redis = { set: jest.fn().mockResolvedValue(null), pttl: jest.fn().mockResolvedValue(2000) };
    const before = Date.now();
    const { retryAt } = await sync.takeSlot("k", { redis });
    expect(retryAt.getTime()).toBeGreaterThanOrEqual(before + 2000);
  });

  it("fails open when Redis throws", async () => {
    jest.spyOn(console, "warn").mockImplementation(() => {});
    const redis = { set: jest.fn().mockRejectedValue(new Error("down")) };
    await expect(sync.takeSlot("k", { redis })).resolves.toEqual({ ok: true });
  });
});

describe("releaseSlot", () => {
  it("deletes the key, and a Redis failure is only a warning", async () => {
    const del = jest.fn().mockResolvedValue(1);
    await sync.releaseSlot("k", { redis: { del } });
    expect(del).toHaveBeenCalledWith("k");
    jest.spyOn(console, "warn").mockImplementation(() => {});
    await expect(sync.releaseSlot("k", { redis: { del: jest.fn().mockRejectedValue(new Error("x")) } })).resolves.toBeUndefined();
  });
});

describe("applyProviderStatus", () => {
  const spyEvents = () => jest.spyOn(ShipmentEvent, "insertMany").mockResolvedValue([{}]);

  it("is a no-op for an unchanged status (no options given)", async () => {
    const unchanged = { ...SHIP, status: "exception", providerStatus: null };
    await expect(sync.applyProviderStatus(unchanged)).resolves.toMatchObject({ shipment: unchanged, changed: false, result: "unchanged" });
  });

  it("never walks back from a final status; it only writes a note", async () => {
    const insert = spyEvents();
    const done = { ...SHIP, status: "delivered", providerStatus: "delivered" };
    const r = await sync.applyProviderStatus(done, { providerStatus: "in_review" });
    expect(r).toMatchObject({ changed: false, result: "regression" });
    expect(insert.mock.calls[0][0]).toHaveLength(1);
    expect(insert.mock.calls[0][0][0]).toMatchObject({ type: "note", text: "Steadfast reported in_review after delivered; kept delivered" });
  });

  it("returns the fresh row when a concurrent change won, and the given one when it vanished", async () => {
    const fresh = { ...SHIP, status: "in_transit" };
    jest.spyOn(Shipment, "findOneAndUpdate").mockReturnValue(lean(null));
    jest.spyOn(Shipment, "findById").mockReturnValueOnce(lean(fresh)).mockReturnValueOnce(lean(null));
    expect(await sync.applyProviderStatus(SHIP, { providerStatus: "delivered" })).toMatchObject({ shipment: fresh, changed: false });
    expect(await sync.applyProviderStatus(SHIP, { providerStatus: "delivered" })).toMatchObject({ shipment: SHIP, changed: false });
  });

  it("writes the status event, mirrors it onto the order and notifies; a missing actor is null", async () => {
    const updated = { ...SHIP, status: "delivered", providerStatus: "delivered" };
    jest.spyOn(Shipment, "findOneAndUpdate").mockReturnValue(lean(updated));
    const insert = spyEvents();
    const orderUpdate = jest.spyOn(Order, "updateOne").mockResolvedValue({});
    const notify = jest.spyOn(shipmentService, "notify").mockResolvedValue();
    const r = await sync.applyProviderStatus(SHIP, { providerStatus: "delivered", actor: { id: "u1", name: "Ann" } });
    expect(r).toMatchObject({ shipment: updated, changed: true, result: "applied" });
    expect(insert.mock.calls[0][0][0]).toMatchObject({ actor: { userId: "u1", name: "Ann" }, source: "poll" });
    expect(orderUpdate).toHaveBeenCalled();
    expect(notify).toHaveBeenCalledWith(updated);
    await sync.applyProviderStatus({ ...SHIP, providerStatus: "x" }, { providerStatus: "delivered", actor: {} });
    expect(insert.mock.calls[1][0][0].actor).toEqual({ userId: null, name: null });
    await sync.applyProviderStatus(SHIP, { providerStatus: "delivered", actor: null });
    expect(insert.mock.calls[2][0][0].actor).toBeNull();
  });

  it("keeps the raw provider status when the mapper has none", async () => {
    const updated = { ...SHIP, status: "exception" };
    const find = jest.spyOn(Shipment, "findOneAndUpdate").mockReturnValue(lean(updated));
    spyEvents();
    jest.spyOn(Order, "updateOne").mockResolvedValue({});
    jest.spyOn(shipmentService, "notify").mockResolvedValue();
    await sync.applyProviderStatus({ ...SHIP, providerStatus: "old" }, { providerStatus: undefined });
    expect(find.mock.calls[0][1].$set.providerStatus).toBeNull();
  });
});

describe("a replayed tracking insert", () => {
  const dup = { code: 11000 };
  const refreshWith = async (err) => {
    jest.spyOn(Shipment, "findById").mockReturnValue(lean({ ...SHIP, consignmentId: "1", invoice: "I", status: "booked", active: true }));
    jest.spyOn(shipmentService, "loadContext").mockResolvedValue({
      ctx: {},
      // The real Steadfast provider with its calls stubbed: the sync reads its capabilities and mapper (P4)
      provider: Object.assign(Object.create(require("../../src/service/couriers/providers/steadfast/steadfastProvider").steadfastProvider), {
        getStatus: async () => ({ providerStatus: "in_review" }), getTracking: async () => [{ externalId: "e1", text: "t", occurredAt: "2026-01-01T00:00:00Z" }],
      }),
    });
    jest.spyOn(shipmentService, "providerCtx").mockReturnValue({});
    jest.spyOn(require("../../src/service/couriers/courierIntegrationState.service"), "assertCanCall").mockResolvedValue();
    jest.spyOn(require("../../src/config/redis.config").cache, "set").mockResolvedValue("OK");
    jest.spyOn(Shipment, "updateOne").mockResolvedValue({});
    // The first call is the shared poll claim (S6-T3); the status write then loses to a concurrent change
    jest.spyOn(Shipment, "findOneAndUpdate").mockReturnValueOnce(lean({ ...SHIP })).mockReturnValue(lean(null));
    jest.spyOn(ShipmentEvent, "insertMany").mockRejectedValue(err);
    return sync.refreshShipment("s1");
  };

  it.each([
    ["insertedDocs", Object.assign(new Error("dup"), dup, { insertedDocs: [{}, {}] }), 2],
    ["result.insertedCount", Object.assign(new Error("dup"), dup, { result: { insertedCount: 3 } }), 3],
    ["result.result.nInserted", Object.assign(new Error("dup"), dup, { result: { result: { nInserted: 1 } } }), 1],
    ["nothing reported", Object.assign(new Error("dup"), dup), 0],
    ["write errors all duplicates (code on the error)", Object.assign(new Error("w"), { writeErrors: [{ code: 11000 }] }), 0],
    ["write errors all duplicates (code on err)", Object.assign(new Error("w"), { writeErrors: [{ err: { code: 11000 } }] }), 0],
  ])("counts %s", async (_name, err, added) => {
    const r = await refreshWith(err);
    expect(r.eventsAdded).toBe(added);
  });

  it("rethrows any other insert error", async () => {
    await expect(refreshWith(Object.assign(new Error("boom"), { code: 1 }))).rejects.toThrow("boom");
    await expect(refreshWith(Object.assign(new Error("w"), { writeErrors: [{ code: 5 }] }))).rejects.toThrow("w");
  });
});

describe("refreshShipment guards", () => {
  it("404s for an unknown shipment and 422s for one that cannot be refreshed", async () => {
    jest.spyOn(Shipment, "findById").mockReturnValueOnce(lean(null)).mockReturnValueOnce(lean({ ...SHIP, status: "failed", active: false }));
    await expect(sync.refreshShipment("x")).rejects.toMatchObject({ statusCode: 404 });
    await expect(sync.refreshShipment("x")).rejects.toMatchObject({ statusCode: 422 });
  });
});
