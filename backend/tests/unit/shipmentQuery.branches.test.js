// Branch coverage for shipmentQuery.service: the pure reason rules and the argument defaults.
// The Mongo-backed behaviour is covered by tests/integration/shipmentList.test.js.
jest.mock("../../src/config/redis.config", () => require("../mocks/redisCache"));

const mongoose = require("mongoose");
const Shipment = require("../../src/models/shipment.model");
const query = require("../../src/service/couriers/shipmentQuery.service");

const NOW = new Date("2026-06-01T00:00:00Z");
const ago = (ms) => new Date(NOW.getTime() - ms);
const MIN = 60000;
const DAY = 24 * 3600000;

afterEach(() => jest.restoreAllMocks());

const findChain = (rows) => {
  const chain = { sort: () => chain, limit: () => chain, populate: () => chain, lean: () => Promise.resolve(rows) };
  return jest.spyOn(Shipment, "find").mockReturnValue(chain);
};

describe("attentionReasonOf", () => {
  it("is null for a healthy shipment, with or without a createdAt", () => {
    expect(query.attentionReasonOf({ status: "booked", active: true, createdAt: ago(DAY) }, NOW)).toBeNull();
    expect(query.attentionReasonOf({ status: "unknown_booking" }, NOW)).toBeNull();
    expect(query.attentionReasonOf({ status: "in_transit", active: true }, NOW)).toBeNull();
  });

  it("reads createdAt as a Date or as text, and uses the clock when no now is given", () => {
    expect(query.attentionReasonOf({ status: "unknown_booking", createdAt: ago(31 * MIN).toISOString() }, NOW)).toBe("unknown");
    expect(query.attentionReasonOf({ status: "unknown_booking", createdAt: ago(5 * MIN) }, NOW)).toBeNull();
    expect(query.attentionReasonOf({ status: "failed" })).toBe("failed");
  });

  it("names a stalled booking, an exception and a stale parcel", () => {
    expect(query.attentionReasonOf({ status: "booking", reconcile: { lastResult: "stalled" } }, NOW)).toBe("stalled");
    expect(query.attentionReasonOf({ status: "exception" }, NOW)).toBe("exception");
    expect(query.attentionReasonOf({ status: "in_transit", active: true, createdAt: ago(46 * DAY) }, NOW)).toBe("stale");
    expect(query.attentionReasonOf({ status: "delivered", active: true, createdAt: ago(46 * DAY) }, NOW)).toBeNull();
    // Review L5: a courier whose status sync does not exist yet (Pathao, Sprint 4) is never stale
    expect(query.attentionReasonOf({ provider: "pathao", status: "booked", active: true, createdAt: ago(46 * DAY) }, NOW)).toBeNull();
    expect(query.attentionReasonOf({ provider: "steadfast", status: "booked", active: true, createdAt: ago(46 * DAY) }, NOW)).toBe("stale");
  });

  it("lists a provider cancel request until staff has verified it", () => {
    const open = { status: "booked", providerCancelRequest: { externalId: "c1", verifyStatus: "pending" } };
    expect(query.attentionReasonOf(open, NOW)).toBe("provider-cancel-request");
    expect(query.attentionReasonOf({ ...open, providerCancelRequest: { externalId: "c1", verifyStatus: "approved" } }, NOW)).toBeNull();
    expect(query.attentionReasonOf({ status: "booked", providerCancelRequest: {} }, NOW)).toBeNull();
  });
});

describe("attentionMatch", () => {
  it("has one arm per reason and takes the clock when none is given", () => {
    expect(query.attentionMatch(NOW).$or).toHaveLength(query.ATTENTION_REASONS.length);
    expect(query.attentionMatch().$or).toHaveLength(query.ATTENTION_REASONS.length);
  });
});

describe("listShipments", () => {
  it("lists with no options at all", async () => {
    const find = findChain([]);
    await expect(query.listShipments()).resolves.toEqual({ items: [], nextCursor: null });
    expect(find).toHaveBeenCalledWith({});
  });

  it("builds the filter from status, range, batch, text and cursor", async () => {
    const id = new mongoose.Types.ObjectId();
    const rows = [{ _id: new mongoose.Types.ObjectId() }, { _id: new mongoose.Types.ObjectId() }];
    const find = findChain(rows);
    const r = await query.listShipments({
      status: ["booked"], q: " +880 1712-345678 ", from: new Date("2026-01-01T00:00:00.000Z"), to: new Date("2026-01-02T23:59:59.999Z"),
      batch: String(id), cursor: String(id), limit: 1,
    });
    expect(r.items).toHaveLength(1);
    expect(r.nextCursor).toBe(String(rows[0]._id));
    const filter = find.mock.calls[0][0];
    expect(JSON.stringify(filter)).toContain("23:59:59.999");
    expect(filter.$and).toHaveLength(2);
  });

  it("ignores empty status and blank text, and folds a short numeric text without a phone pattern", async () => {
    const find = findChain([]);
    await query.listShipments({ status: [], q: "   " });
    expect(find).toHaveBeenLastCalledWith({});
    await query.listShipments({ q: "12" });
    const or = find.mock.calls[1][0].$and[0].$or;
    expect(or.some((c) => c.consignmentId === "12")).toBe(true);
    expect(or.some((c) => c["recipient.phone"])).toBe(false);
    await query.listShipments({ q: "SL-abc" });
    expect(find.mock.calls[2][0].$and[0].$or.some((c) => c.consignmentId)).toBe(false);
  });
});

describe("countShipments", () => {
  it("counts with no options, ignoring statuses it does not know", async () => {
    jest.spyOn(Shipment, "aggregate").mockResolvedValue([{ _id: "booked", n: 2 }, { _id: "mystery", n: 9 }]);
    const count = jest.spyOn(Shipment, "countDocuments").mockResolvedValue(4);
    const r = await query.countShipments();
    expect(r).toMatchObject({ all: 2, attention: 4 });
    expect(r.byStatus.mystery).toBeUndefined();
    expect(count).toHaveBeenCalled();
  });

  it("narrows the status counts by range and batch", async () => {
    const agg = jest.spyOn(Shipment, "aggregate").mockResolvedValue([]);
    jest.spyOn(Shipment, "countDocuments").mockResolvedValue(0);
    const batch = String(new mongoose.Types.ObjectId());
    await query.countShipments({ from: "2026-01-01T00:00:00Z", batch, now: NOW });
    const match = agg.mock.calls[0][0][0].$match;
    expect(match.createdAt.$gte).toEqual(new Date("2026-01-01T00:00:00Z"));
    expect(String(match.batch)).toBe(batch);
  });
});

describe("listAttention", () => {
  const row = (over) => ({ _id: new mongoose.Types.ObjectId(), status: "failed", createdAt: ago(DAY), ...over });

  it("lists everything with no options, shaping since and tries", async () => {
    findChain([row({ error: { at: ago(MIN) }, reconcile: { tries: 3 } }), row()]);
    const r = await query.listAttention();
    expect(r.items[0]).toMatchObject({ reason: "failed", tries: 3 });
    expect(r.items[0].since).toEqual(ago(MIN));
    expect(r.items[1].tries).toBe(0);
    expect(r.items[1].since).toEqual(r.items[1].shipment.createdAt);
  });

  it("filters to one reason, with earlier reasons excluded for a later one", async () => {
    const find = findChain([]);
    await query.listAttention({ reason: "failed", now: NOW });
    expect(find.mock.calls[0][0]).toEqual({ $and: [{ status: "failed" }] });
    await query.listAttention({ reason: "unknown", now: NOW, limit: 5 });
    const f = find.mock.calls[1][0];
    expect(JSON.stringify(f)).toContain("$nor");
  });
});

describe("attentionCounts and overview defaults", () => {
  it("counts every reason with the clock when no now is given", async () => {
    const count = jest.spyOn(Shipment, "countDocuments").mockResolvedValue(2);
    const out = await query.attentionCounts();
    expect(Object.keys(out)).toEqual(query.ATTENTION_REASONS);
    expect(count).toHaveBeenCalledTimes(query.ATTENTION_REASONS.length);
  });

  it("ignores an unknown status group, shows a recipient-less delivery with a null name, and reports no rate without finals", async () => {
    const from = new Date("2026-05-30T00:00:00Z");
    const to = new Date("2026-06-01T00:00:00Z");
    jest.spyOn(Shipment, "countDocuments").mockResolvedValue(0);
    jest.spyOn(Shipment, "aggregate").mockImplementation((pipeline) => Promise.resolve(pipeline[1]?.$group?._id === "$status" && pipeline[0].$match.createdAt ? [{ _id: "legacy_status", n: 4 }] : []));
    jest.spyOn(Shipment, "find").mockReturnValue({ sort: () => ({ limit: () => ({ select: () => ({ lean: () => Promise.resolve([{ _id: new mongoose.Types.ObjectId(), invoice: "I-1", codAmount: 5, sync: { finalAt: to } }]) }) }) }) });
    const out = await query.overview({ from, to });
    expect(out.counts.booked).toBe(0);
    expect(out.successRate).toBeNull();
    expect(out.avgHoursToDeliver).toBeNull();
    expect(out.recentDelivered[0].recipientName).toBeNull();
    expect(out.daily.length).toBeGreaterThan(1);
  });
});
