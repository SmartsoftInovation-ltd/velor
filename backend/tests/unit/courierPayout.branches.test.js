// Branch coverage for courierPayout.service: row defaults, balance failure shapes, report defaults
// and the CSV cap. Models, the booking context and the Redis cache are stubbed.
jest.mock("../../src/models/shipment.model", () => ({ findOne: jest.fn(), find: jest.fn(), updateOne: jest.fn(), updateMany: jest.fn(), aggregate: jest.fn() }));
jest.mock("../../src/models/courierPayout.model", () => ({ findOne: jest.fn(), find: jest.fn(), findOneAndUpdate: jest.fn(), updateOne: jest.fn() }));
jest.mock("../../src/tenancy/context", () => ({ getTenantId: () => "t1" }));
jest.mock("../../src/service/couriers/shipment.service", () => ({ loadContext: jest.fn(), providerCtx: jest.fn(() => ({})), recordProviderSuccess: jest.fn().mockResolvedValue() }));
jest.mock("../../src/service/couriers/courierIntegrationState.service", () => ({ assertCanCall: jest.fn().mockResolvedValue() }));
jest.mock("../../src/config/redis.config", () => require("../mocks/redisCache"));

const mongoose = require("mongoose");
const Shipment = require("../../src/models/shipment.model");
const CourierPayout = require("../../src/models/courierPayout.model");
const shipmentService = require("../../src/service/couriers/shipment.service");
const { cache } = require("../../src/config/redis.config");
const { customError } = require("../../src/lib/CustomError");
const payout = require("../../src/service/couriers/courierPayout.service");

const lean = (value) => ({ lean: () => Promise.resolve(value) });
const NOW = new Date("2026-06-01T10:00:00Z");
const now = () => NOW;
const provider = { listPayouts: jest.fn(), getPayout: jest.fn(), getBalance: jest.fn() };
const oid = () => new mongoose.Types.ObjectId();

beforeEach(() => {
  jest.clearAllMocks();
  shipmentService.loadContext.mockResolvedValue({ ctx: {}, provider });
  CourierPayout.find.mockReturnValue({ sort: () => ({ limit: () => ({ select: () => lean([]) }) }) });
  CourierPayout.updateOne.mockResolvedValue({});
  Shipment.updateOne.mockResolvedValue({});
  Shipment.updateMany.mockResolvedValue({});
});

describe("syncPayouts", () => {
  const bareRow = { paymentId: "p1", amount: 1, charges: 0, total: 1, dueBills: 0, paidBills: 0 };

  it("stores a bare row with null optional fields, reads its detail, and matches nothing for an unknown parcel", async () => {
    CourierPayout.findOne.mockReturnValue(lean(null));
    const stored = { _id: oid(), paymentId: "p1", paidAt: null };
    CourierPayout.findOneAndUpdate.mockReturnValue(lean(stored));
    Shipment.findOne.mockReturnValue({ select: () => lean(null) });
    provider.listPayouts.mockResolvedValue({ items: [bareRow], hasMore: false });
    provider.getPayout.mockResolvedValue({ parcels: [{ invoice: "I-1", consignmentId: 5 }, { consignmentId: 6 }] });
    const totals = await payout.syncPayouts({ now });
    expect(totals).toEqual({ fetched: 1, created: 1, detailed: 1, matched: 0 });
    const fields = CourierPayout.findOneAndUpdate.mock.calls[0][1].$set;
    expect(fields).toMatchObject({ method: null, statusLabel: null, readyAt: null, paidAt: null });
    expect(fields).not.toHaveProperty("providerCreatedAt");
    expect(CourierPayout.findOneAndUpdate.mock.calls[0][1].$setOnInsert).toMatchObject({ providerCreatedAt: NOW });
  });

  it("keeps the first created time, uses readyAt or paidAt when it is the only one, and defaults the options", async () => {
    CourierPayout.findOne.mockReturnValueOnce(lean({ providerCreatedAt: new Date("2026-01-01"), parcels: [{}], paidAt: null }));
    CourierPayout.findOneAndUpdate.mockReturnValue(lean({ _id: oid(), paymentId: "p1", paidAt: null, parcels: [{}] }));
    provider.listPayouts.mockResolvedValue({ items: [{ ...bareRow, readyAt: new Date("2026-02-01") }], hasMore: true });
    await payout.syncPayouts();
    // Never rewritten: the field lives in $setOnInsert only
    expect(CourierPayout.findOneAndUpdate.mock.calls[0][1].$set).not.toHaveProperty("providerCreatedAt");
    expect(CourierPayout.findOneAndUpdate.mock.calls[0][1].$setOnInsert.providerCreatedAt).toEqual(new Date("2026-02-01"));

    CourierPayout.findOne.mockReturnValueOnce(lean(null));
    CourierPayout.findOneAndUpdate.mockReturnValue(lean({ _id: oid(), paymentId: "p1", paidAt: null }));
    provider.getPayout.mockResolvedValue({ parcels: [] });
    provider.listPayouts.mockResolvedValue({ items: [{ ...bareRow, paidAt: new Date("2026-03-01") }], hasMore: false });
    await payout.syncPayouts({ maxPages: 1 });
    expect(CourierPayout.findOneAndUpdate.mock.calls.at(-2)[1].$setOnInsert.providerCreatedAt).toEqual(new Date("2026-03-01"));
  });

  it("moves the paid date onto the shipments when a ready payout was paid, and stops when a known page has no waiting payouts", async () => {
    const id = oid();
    CourierPayout.findOne.mockReturnValue(lean({ parcels: [{}], paidAt: null }));
    const paidAt = new Date("2026-04-01");
    CourierPayout.findOneAndUpdate.mockReturnValue(lean({ _id: id, paymentId: "p1", paidAt, parcels: [{}] }));
    provider.listPayouts.mockResolvedValue({ items: [{ ...bareRow, paidAt }], hasMore: true });
    await payout.syncPayouts({ now });
    expect(Shipment.updateMany).toHaveBeenCalledWith({ "payout.payoutId": id }, { $set: { "payout.paidAt": paidAt } });
    expect(provider.listPayouts).toHaveBeenCalledTimes(1);
  });

  it("clears the shipments' paid date when the payout lost it, and keeps walking while a waiting payout is unseen", async () => {
    const id = oid();
    CourierPayout.find.mockReturnValue({ sort: () => ({ limit: () => ({ select: () => lean([{ paymentId: "other" }]) }) }) });
    CourierPayout.findOne.mockReturnValue(lean({ parcels: [{}], paidAt: new Date("2026-04-01") }));
    CourierPayout.findOneAndUpdate.mockReturnValue(lean({ _id: id, paymentId: "p1", paidAt: null, parcels: [{}] }));
    provider.listPayouts.mockResolvedValue({ items: [bareRow], hasMore: true });
    await payout.syncPayouts({ now, maxPages: 2 });
    expect(Shipment.updateMany).toHaveBeenCalledWith({ "payout.payoutId": id }, { $set: { "payout.paidAt": null } });
    expect(provider.listPayouts).toHaveBeenCalledTimes(2);
  });

  it("does not rematch a shipment already matched twice by one payout, and skips one already on it", async () => {
    CourierPayout.findOne.mockReturnValue(lean(null));
    CourierPayout.findOneAndUpdate.mockReturnValue(lean({ _id: oid(), paymentId: "p1", paidAt: null }));
    const sid = oid();
    Shipment.findOne.mockReturnValue({ select: () => lean({ _id: sid }) });
    provider.listPayouts.mockResolvedValue({ items: [bareRow], hasMore: false });
    provider.getPayout.mockResolvedValue({ parcels: [{ invoice: "I-1" }, { invoice: "I-1" }] });
    const totals = await payout.syncPayouts({ now });
    expect(totals.matched).toBe(1);
    expect(Shipment.updateOne).toHaveBeenCalledTimes(1);
  });
});

describe("balance", () => {
  beforeEach(async () => { await cache.del?.("p:courier:balance:t1"); });
  afterEach(() => { delete process.env.COURIER_BALANCE_CACHE_SEC; });

  it("answers a cached value, ignores a corrupt one, and sets the ttl from the env", async () => {
    await cache.set("p:courier:balance:t1", JSON.stringify({ balance: 12, cachedAt: "x" }));
    await expect(payout.balance({ now })).resolves.toEqual({ balance: 12, cachedAt: "x" });
    await cache.set("p:courier:balance:t1", "not json");
    provider.getBalance.mockResolvedValue({ balance: 5.555 });
    process.env.COURIER_BALANCE_CACHE_SEC = "60";
    const spy = jest.spyOn(cache, "set");
    await expect(payout.balance()).resolves.toMatchObject({ balance: 5.56 });
    expect(spy).toHaveBeenCalledWith("p:courier:balance:t1", expect.any(String), "EX", 60);
    spy.mockRestore();
  });

  it("maps an internal error code to the public one, keeps a public coded error, and hides anything else", async () => {
    await cache.set("p:courier:balance:t1", "{}");
    provider.getBalance.mockRejectedValue(new customError("x", 404, "COURIER_NOT_FOUND"));
    await expect(payout.balance()).rejects.toMatchObject({ statusCode: 502, code: "COURIER_UNAVAILABLE" });
    const coded = new customError("paused", 503, "COURIER_PAUSED");
    provider.getBalance.mockRejectedValue(coded);
    await expect(payout.balance()).rejects.toBe(coded);
    provider.getBalance.mockRejectedValue(new customError("no code", 500));
    await expect(payout.balance()).rejects.toMatchObject({ statusCode: 502, code: "COURIER_UNAVAILABLE" });
    provider.getBalance.mockRejectedValue(new Error("network"));
    await expect(payout.balance()).rejects.toMatchObject({ statusCode: 502, code: "COURIER_UNAVAILABLE" });
  });

  it("a null balance from the provider keeps the 502 and is not cached (F17)", async () => {
    const spy = jest.spyOn(cache, "set");
    provider.getBalance.mockResolvedValue({ balance: null });
    await expect(payout.balance()).rejects.toMatchObject({ statusCode: 502, code: "COURIER_UNAVAILABLE" });
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it("rejects a non-numeric balance and answers even when the cache write fails", async () => {
    provider.getBalance.mockResolvedValue({ balance: "n/a" });
    await expect(payout.balance()).rejects.toMatchObject({ statusCode: 502 });
    provider.getBalance.mockResolvedValue(undefined);
    await expect(payout.balance()).rejects.toMatchObject({ statusCode: 502 });
    provider.getBalance.mockResolvedValue({ balance: 3 });
    const spy = jest.spyOn(cache, "set").mockRejectedValue(new Error("redis down"));
    await expect(payout.balance({ now })).resolves.toEqual({ balance: 3, cachedAt: NOW.toISOString() });
    spy.mockRestore();
  });
});

describe("COD report", () => {
  const ship = (over = {}) => ({ _id: oid(), invoice: "I", status: "delivered", codAmount: 100, ...over });

  it("summarises with no arguments, and counts only confirmed and paid parcels as delivered and paid out", async () => {
    Shipment.aggregate.mockResolvedValue([
      { _id: { status: "delivered", paid: true }, count: 1, cod: 100, collected: 90, charges: 10 },
      { _id: { status: "booked", paid: false }, count: 2, cod: 50, collected: 50, charges: 0 },
      { _id: { status: "awaiting_approval", paid: false }, count: 1, cod: 25, collected: 25, charges: 0 },
    ]);
    const out = await payout.codSummary();
    expect(out).toMatchObject({ booked: 175, awaitingApproval: 25, delivered: 90, paidOut: 90, outstanding: 0 });
    expect(Shipment.aggregate.mock.calls[0][0][0].$match.createdAt).toBeUndefined();
  });

  it("pages rows with default arguments, a cursor, and a range; shapes sparse rows", async () => {
    const find = jest.fn(() => ({ sort: () => ({ limit: () => lean([ship({ consignmentId: undefined, codCollected: 80, deliveryCharge: 0, payout: { paymentId: "p", paidAt: NOW } }), ship({ status: "booked", deliveryCharge: null })]) }) }));
    Shipment.find.mockImplementation(find);
    const page = await payout.codRows();
    expect(page.items[0]).toMatchObject({ consignmentId: null, collected: 80, deliveryCharge: 0, payment: "p" });
    expect(page.items[1]).toMatchObject({ collected: null, deliveryCharge: null, payment: null, paidAt: null });
    const cursor = String(oid());
    await payout.codRows({ from: "2026-01-01", to: "2026-02-01", cursor, limit: 1 });
    // P4: every courier unless ?provider names one
    expect(Shipment.find.mock.calls[0][0]).toEqual({ status: { $nin: ["booking", "unknown_booking", "failed"] } });
    const filter = Shipment.find.mock.calls[1][0];
    expect(String(filter._id.$lt)).toBe(cursor);
    expect(filter.createdAt).toEqual({ $gte: new Date("2026-01-01"), $lte: new Date("2026-02-01") });
    await payout.codRows({ provider: "pathao" });
    expect(Shipment.find.mock.calls[2][0]).toEqual({ provider: "pathao", status: { $nin: ["booking", "unknown_booking", "failed"] } });
  });

  it("collects every page up to the cap and says when it cut", async () => {
    const make = (n) => Array.from({ length: n }, () => ship());
    let call = 0;
    Shipment.find.mockImplementation(() => ({ sort: () => ({ limit: (l) => lean(make(call++ === 0 ? l : 1)) }) }));
    const capped = await payout.codRowsAll({ cap: 2 });
    expect(capped).toMatchObject({ truncated: true });
    expect(capped.rows).toHaveLength(2);

    Shipment.find.mockImplementation(() => ({ sort: () => ({ limit: () => lean(make(1)) }) }));
    await expect(payout.codRowsAll()).resolves.toMatchObject({ truncated: false });
  });
});

describe("toCsv", () => {
  it("writes empty cells for missing values, and the truncation marker", () => {
    const csv = payout.toCsv([{ invoice: "=cmd", consignmentId: null, status: "booked", cod: 10, collected: null, deliveryCharge: undefined, payment: null, paidAt: NOW }], { truncatedAt: 3 });
    expect(csv).toContain("\"'=cmd\"");
    expect(csv).toContain("Truncated at 3 rows");
    expect(csv.endsWith("\r\n")).toBe(true);
    expect(payout.toCsv([]).split("\r\n")).toHaveLength(2);
  });
});
