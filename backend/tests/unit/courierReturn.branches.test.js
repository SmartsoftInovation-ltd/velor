// Branch coverage for courierReturn.service: refusal and race paths, receive edge cases, and the
// sync's matching and merge rules. Models, the booking context, stock and the provider are stubbed.
jest.mock("../../src/models/order.model", () => ({ findById: jest.fn(), updateOne: jest.fn() }));
jest.mock("../../src/models/courierReturn.model", () => ({ insertMany: jest.fn() }));
jest.mock("../../src/models/shipment.model", () => ({ findById: jest.fn(), findOne: jest.fn(), find: jest.fn(), findOneAndUpdate: jest.fn(), updateOne: jest.fn(), countDocuments: jest.fn() }));
jest.mock("../../src/models/shipmentEvent.model", () => ({ create: jest.fn() }));
jest.mock("../../src/service/returnedStock.service", () => ({ receivedQuantities: jest.fn(), keyOf: (p, v) => `${String(p?._id ?? p)}:${v ? String(v?._id ?? v) : null}` }));
jest.mock("../../src/service/onlinePayment.service", () => ({ restoreStock: jest.fn(), refreshCatalogue: jest.fn() }));
jest.mock("../../src/service/couriers/courierIntegrationState.service", () => ({ assertCanCall: jest.fn().mockResolvedValue() }));
jest.mock("../../src/service/couriers/shipment.service", () => ({ loadContext: jest.fn(), providerCtx: jest.fn(() => ({})), notify: jest.fn().mockResolvedValue(), recordProviderSuccess: jest.fn().mockResolvedValue() }));

const mongoose = require("mongoose");
const Order = require("../../src/models/order.model");
const CourierReturn = require("../../src/models/courierReturn.model");
const Shipment = require("../../src/models/shipment.model");
const ShipmentEvent = require("../../src/models/shipmentEvent.model");
const { receivedQuantities } = require("../../src/service/returnedStock.service");
const stock = require("../../src/service/onlinePayment.service");
const shipmentService = require("../../src/service/couriers/shipment.service");
const svc = require("../../src/service/couriers/courierReturn.service");

const q = (v) => { const o = { lean: () => Promise.resolve(v), populate: () => o }; return o; };
const oid = () => new mongoose.Types.ObjectId();
const NOW = new Date("2026-06-01T10:00:00Z");
const now = () => NOW;
const provider = { requestReturn: jest.fn(), listReturns: jest.fn(), listCancelRequests: jest.fn(), listParcels: jest.fn() };
const booked = (over = {}) => ({ _id: oid(), order: oid(), status: "booked", active: true, consignmentId: "100", ...over });

beforeEach(() => {
  jest.resetAllMocks();
  shipmentService.loadContext.mockResolvedValue({ ctx: {}, provider });
  shipmentService.providerCtx.mockReturnValue({});
  shipmentService.notify.mockResolvedValue();
  Shipment.updateOne.mockResolvedValue({ matchedCount: 1, modifiedCount: 1 });
  Shipment.find.mockReturnValue(q([]));
  ShipmentEvent.create.mockResolvedValue({});
  require("../../src/service/couriers/courierIntegrationState.service").assertCanCall.mockResolvedValue();
});

describe("requestCancel", () => {
  it("404 for a missing parcel, refuses a non-booked one and one already requested", async () => {
    Shipment.findById.mockReturnValue(q(null));
    await expect(svc.requestCancel(oid())).rejects.toMatchObject({ statusCode: 404 });
    Shipment.findById.mockReturnValue(q(booked({ status: "in_transit" })));
    await expect(svc.requestCancel(oid())).rejects.toMatchObject({ statusCode: 422 });
    Shipment.findById.mockReturnValue(q(booked({ cancelRequest: { at: NOW } })));
    await expect(svc.requestCancel(oid())).rejects.toMatchObject({ data: { reasons: [{ code: "CANCEL_ALREADY_REQUESTED" }] } });
  });

  it("names the rule that now applies after losing a race, or the default when the parcel vanished", async () => {
    const s = booked();
    Shipment.updateOne.mockResolvedValue({ matchedCount: 0 });
    Shipment.findById.mockReturnValueOnce(q(s)).mockReturnValueOnce(q({ ...s, cancelRequest: { at: NOW } }));
    await expect(svc.requestCancel(s._id, { now })).rejects.toMatchObject({ data: { reasons: [{ code: "CANCEL_ALREADY_REQUESTED" }] } });
    Shipment.findById.mockReturnValueOnce(q(s)).mockReturnValueOnce(q(null));
    await expect(svc.requestCancel(s._id, { now })).rejects.toMatchObject({ data: { reasons: [{ code: "NOT_CANCELLABLE" }] } });
    Shipment.findById.mockReturnValueOnce(q(s)).mockReturnValueOnce(q(s));
    await expect(svc.requestCancel(s._id, { now })).rejects.toMatchObject({ data: { reasons: [{ code: "NOT_CANCELLABLE" }] } });
  });

  it("records the request without an actor, and a replayed event is quiet; another error is thrown", async () => {
    const s = booked();
    Shipment.findById.mockReturnValue(q(s));
    ShipmentEvent.create.mockRejectedValueOnce({ code: 11000 });
    const out = await svc.requestCancel(s._id, { now });
    expect(out.instructions.portalUrl).toBeDefined();
    expect(Shipment.updateOne.mock.calls[0][1].$set.cancelRequest).toEqual({ at: NOW, by: null, reason: "" });
    ShipmentEvent.create.mockRejectedValueOnce(null);
    await expect(svc.requestCancel(s._id, { now, actor: { id: "u1" } })).rejects.toBeNull();
  });
});

describe("requestRecall", () => {
  it("404, not recallable, inactive, and a lost claim", async () => {
    Shipment.findById.mockReturnValue(q(null));
    await expect(svc.requestRecall(oid())).rejects.toMatchObject({ statusCode: 404 });
    Shipment.findById.mockReturnValue(q(booked({ active: false })));
    await expect(svc.requestRecall(oid())).rejects.toMatchObject({ statusCode: 422 });
    Shipment.findById.mockReturnValue(q(booked({ status: "delivered" })));
    await expect(svc.requestRecall(oid())).rejects.toMatchObject({ statusCode: 422 });
    Shipment.findById.mockReturnValue(q(booked()));
    Shipment.updateOne.mockResolvedValue({ matchedCount: 0 });
    await expect(svc.requestRecall(oid(), { now })).rejects.toMatchObject({ statusCode: 422 });
  });

  it("gives the claim back on an account error or a refusal; keeps it on an uncertain throw (S6 T2, F6)", async () => {
    Shipment.findById.mockReturnValue(q(booked()));
    provider.requestReturn.mockRejectedValueOnce(Object.assign(new Error("down"), { code: "COURIER_AUTH_FAILED" }));
    await expect(svc.requestRecall(oid(), { now })).rejects.toThrow("down");
    expect(Shipment.updateOne).toHaveBeenCalledTimes(2);
    Shipment.updateOne.mockClear();
    provider.requestReturn.mockRejectedValueOnce(new Error("socket hang up"));
    await expect(svc.requestRecall(oid(), { now })).resolves.toMatchObject({ outcome: "unconfirmed" });
    expect(Shipment.updateOne).toHaveBeenCalledTimes(1);
    provider.requestReturn.mockResolvedValueOnce({ outcome: "refused", reason: "too late" });
    await expect(svc.requestRecall(oid(), { now, reason: "r" })).rejects.toMatchObject({ code: "RECALL_NOT_ALLOWED" });
    expect(provider.requestReturn.mock.calls.at(-1)[2]).toBe("r");
  });

  it("stores the confirmed status (or pending for an unknown one) and keeps an unconfirmed claim", async () => {
    const s = booked();
    Shipment.findById.mockReturnValue(q(s));
    provider.requestReturn.mockResolvedValueOnce({ outcome: "requested", externalId: "9", status: "approved" });
    await expect(svc.requestRecall(s._id, { now, actor: { id: "u", name: "N" } })).resolves.toMatchObject({ outcome: "requested" });
    expect(Shipment.updateOne.mock.calls[1][1].$set["returnRequest.status"]).toBe("approved");
    provider.requestReturn.mockResolvedValueOnce({ outcome: "requested", externalId: "9", status: "weird" });
    await svc.requestRecall(s._id, { now });
    expect(Shipment.updateOne.mock.calls[3][1].$set["returnRequest.status"]).toBe("pending");
    provider.requestReturn.mockResolvedValueOnce({ outcome: "unconfirmed" });
    await expect(svc.requestRecall(s._id, { now })).resolves.toMatchObject({ outcome: "unconfirmed" });
  });
});

describe("listReturns", () => {
  it("defaults to the to-receive tab, takes a range and a cursor, and types and stages each row", async () => {
    const rows = [
      booked({ returnRequest: { status: "completed" } }),
      booked({ status: "partially_delivered" }),
      booked({ status: "cancelled", returnProgress: { providerStatus: "x_return_received" } }),
      booked({ returnRequest: { status: "pending" } }),
      booked({ returnRequest: { status: "approved" } }),
      booked({ returnReceivedAt: NOW, status: "cancelled" }),
      booked({ status: "in_transit" }),
    ];
    Shipment.find.mockReturnValue({ sort: () => ({ limit: () => ({ populate: () => q(rows) }) }) });
    Shipment.countDocuments.mockResolvedValue(1);
    const out = await svc.listReturns({ from: "2026-01-01", cursor: String(oid()), limit: 6 });
    expect(out.items.map((i) => i.stage)).toEqual(["to-receive", "coming-back", "to-receive", "requested", "coming-back", "received"]);
    expect(out.items.map((i) => i.type)).toEqual(["recall", "partial", "cancelled", "recall", "recall", "cancelled"]);
    expect(out.nextCursor).toBe(String(rows[5]._id));
    Shipment.find.mockReturnValue({ sort: () => ({ limit: () => ({ populate: () => q([]) }) }) });
    const plain = await svc.listReturns();
    expect(plain.nextCursor).toBeNull();
    expect(Object.keys(plain.counts)).toHaveLength(4);
  });
});

describe("receiveReturn", () => {
  const P1 = oid();
  const P2 = oid();
  const V = oid();
  let session;
  const arm = (shipment, order) => {
    Shipment.findById.mockReturnValue(q(shipment));
    Order.findById.mockReturnValue(q(order));
    // the in-transaction order write matches only while the order is not Cancelled
    Order.updateOne.mockResolvedValue({ matchedCount: order?.orderStatus === "Cancelled" ? 0 : 1 });
    receivedQuantities.mockResolvedValue(new Map());
    session = { withTransaction: jest.fn(async (fn) => fn()), endSession: jest.fn().mockResolvedValue() };
    jest.spyOn(mongoose, "startSession").mockResolvedValue(session);
    CourierReturn.insertMany.mockResolvedValue([]);
    stock.restoreStock.mockResolvedValue();
    stock.refreshCatalogue.mockResolvedValue();
  };
  const order = (over = {}) => ({ _id: oid(), orderStatus: "Courier", items: [{ product: P1, quantity: 2, name: "A" }, { product: { _id: P2 }, variant: { _id: V }, quantity: 3 }, { product: P1 }], ...over });
  afterEach(() => jest.restoreAllMocks());

  it("404, already received, not receivable, order gone", async () => {
    Shipment.findById.mockReturnValue(q(null));
    await expect(svc.receiveReturn(oid(), { lines: [] })).rejects.toMatchObject({ statusCode: 404 });
    Shipment.findById.mockReturnValue(q(booked({ status: "cancelled", returnReceivedAt: NOW })));
    await expect(svc.receiveReturn(oid(), { lines: [] })).rejects.toMatchObject({ code: "ALREADY_RECEIVED" });
    Shipment.findById.mockReturnValue(q(booked()));
    await expect(svc.receiveReturn(oid(), { lines: [] })).rejects.toMatchObject({ statusCode: 422 });
    arm(booked({ status: "cancelled" }), null);
    await expect(svc.receiveReturn(oid(), { lines: [] })).rejects.toMatchObject({ statusCode: 422 });
  });

  it("reports unknown lines and too many units together, and merges repeated lines", async () => {
    arm(booked({ status: "cancelled" }), order());
    receivedQuantities.mockResolvedValue(new Map([[`${P1}:null`, 1]]));
    const err = await svc.receiveReturn(oid(), { lines: [{ productId: String(oid()), quantity: 1 }, { productId: String(P1), quantity: 1 }, { productId: String(P1), quantity: 1 }, { productId: String(P2), variantId: String(V), quantity: 9 }] }).catch((e) => e);
    expect(err.data.reasons.map((r) => r.code).sort()).toEqual(["QUANTITY_EXCEEDS_SHIPPED", "QUANTITY_EXCEEDS_SHIPPED", "UNKNOWN_LINE"]);
  });

  it("puts stock back in a fixed order for a completed recall and a part delivery, with the note", async () => {
    const ship = booked({ status: "in_transit", returnRequest: { status: "completed" } });
    arm(ship, order());
    const out = await svc.receiveReturn(ship._id, { lines: [{ productId: String(P2), variantId: String(V), quantity: 1 }, { productId: String(P1), quantity: 2 }], note: "boxed", actor: { id: "u1", name: "N" }, now });
    expect(out.units).toBe(3);
    expect(CourierReturn.insertMany.mock.calls[0][0][0].reason).toBe("return_request");
    expect(out.received.map((r) => r.productId)).toEqual([...[String(P1), String(P2)].sort()]);
    expect(ShipmentEvent.create.mock.calls[0][0][0].text).toContain("Note: boxed");
    expect(stock.refreshCatalogue).toHaveBeenCalled();

    const part = booked({ status: "partially_delivered" });
    arm(part, order());
    await svc.receiveReturn(part._id, { lines: [{ productId: String(P1), quantity: 1 }] });
    expect(CourierReturn.insertMany.mock.calls.at(-1)[0][0]).toMatchObject({ reason: "partial_delivery", receivedBy: null });
  });

  it("adds nothing for a cancelled order (zero units included) and still stamps it; a live order refuses zero units", async () => {
    const ship = booked({ status: "cancelled" });
    arm(ship, order({ orderStatus: "Cancelled" }));
    const out = await svc.receiveReturn(ship._id, { lines: [{ productId: String(P1), quantity: 1 }], now });
    expect(out.received).toEqual([]);
    expect(CourierReturn.insertMany).not.toHaveBeenCalled();
    expect(stock.refreshCatalogue).not.toHaveBeenCalled();
    const zero = await svc.receiveReturn(ship._id, { lines: [{ productId: String(P1), quantity: 0 }], now });
    expect(zero).toMatchObject({ units: 0, received: [] });
    // M1: on a live order, every quantity 0 is refused and nothing is stamped
    arm(ship, order());
    Shipment.updateOne.mockClear();
    const err = await svc.receiveReturn(ship._id, { lines: [{ productId: String(P1), quantity: 0 }], now }).catch((e) => e);
    expect(err).toMatchObject({ statusCode: 422, code: "SHIPMENT_NOT_ELIGIBLE" });
    expect(err.data.reasons).toEqual([{ code: "NOTHING_RECEIVED", message: "Enter at least one item that came back." }]);
    expect(Shipment.updateOne).not.toHaveBeenCalled();
    expect(CourierReturn.insertMany).not.toHaveBeenCalled();
  });

  it("decides on the in-transaction order write: an order cancelled after the first read gets no stock", async () => {
    const ship = booked({ status: "cancelled" });
    arm(ship, order());
    Order.updateOne.mockResolvedValue({ matchedCount: 0 });
    const out = await svc.receiveReturn(ship._id, { lines: [{ productId: String(P1), quantity: 2 }], now });
    expect(Order.updateOne.mock.calls[0][0]).toMatchObject({ orderStatus: { $ne: "Cancelled" } });
    expect(Order.updateOne.mock.calls[0][2]).toEqual({ session });
    expect(out).toMatchObject({ units: 2, received: [] });
    expect(CourierReturn.insertMany).not.toHaveBeenCalled();
    expect(stock.restoreStock).not.toHaveBeenCalled();
    expect(stock.refreshCatalogue).not.toHaveBeenCalled();
    expect(ShipmentEvent.create).toHaveBeenCalled();
  });

  it("answers ALREADY_RECEIVED when a parallel receive won, and still ends the session", async () => {
    const ship = booked({ status: "cancelled" });
    arm(ship, order());
    Shipment.updateOne.mockResolvedValue({ matchedCount: 0 });
    await expect(svc.receiveReturn(ship._id, { lines: [{ productId: String(P1), quantity: 1 }] })).rejects.toMatchObject({ code: "ALREADY_RECEIVED" });
    expect(session.endSession).toHaveBeenCalled();
  });
});

describe("syncReturnRequests", () => {
  const row = (over = {}) => ({ externalId: "r1", consignmentId: "100", invoice: "I-1", status: "approved", ...over });

  it("matches by request id, consignment or invoice; skips an unmatched row; follows pages", async () => {
    provider.listReturns.mockResolvedValueOnce({ items: [row(), row({ externalId: null }), row({ externalId: null, consignmentId: null }), row({ externalId: null, consignmentId: null, invoice: null })], hasMore: true })
      .mockResolvedValueOnce({ items: [], hasMore: false });
    Shipment.findOne.mockReturnValueOnce(q(null)).mockReturnValueOnce(q(null)).mockReturnValueOnce(q(null)) // row 1 misses all
      .mockReturnValueOnce(q(null)).mockReturnValueOnce(q(null)) // row 2: consignment, invoice miss
      .mockReturnValueOnce(q(null)); // row 3 invoice
    await expect(svc.syncReturnRequests({ now })).resolves.toEqual({ seen: 4, updated: 0 });
    expect(provider.listReturns).toHaveBeenCalledTimes(2);
    // Final I1: Steadfast answered, so the store's health records one success (not one per page)
    expect(shipmentService.recordProviderSuccess).toHaveBeenCalledTimes(1);
  });

  it("writes the whole request for a portal recall (status needed), merges an existing one, and notes only a status change", async () => {
    const portal = booked();
    const withReq = booked({ returnRequest: { externalId: "r1", status: "pending" } });
    const same = booked({ returnRequest: { externalId: "r1", status: "approved" } });
    provider.listReturns.mockResolvedValue({
      items: [row({ status: "weird" }), row({ updatedAt: NOW, reason: "why" }), row({ externalId: "r2", status: "approved" }), row({ status: "approved" }), row({ status: null, externalId: "r3" })],
      hasMore: false,
    });
    Shipment.findOne.mockReturnValueOnce(q(portal)).mockReturnValueOnce(q(portal)).mockReturnValueOnce(q(withReq)).mockReturnValueOnce(q(same)).mockReturnValueOnce(q(withReq));
    Shipment.findOneAndUpdate
      .mockReturnValueOnce(q({ ...portal, returnRequest: { externalId: "r1", status: "approved" } }))
      .mockReturnValueOnce(q({ ...withReq, returnRequest: { externalId: "r2", status: "approved" } }))
      .mockReturnValueOnce(q({ ...withReq, returnRequest: { externalId: "r3", status: "pending" } }));
    const out = await svc.syncReturnRequests({ now });
    expect(out).toEqual({ seen: 5, updated: 3 });
    expect(ShipmentEvent.create).toHaveBeenCalledTimes(2);
    expect(ShipmentEvent.create.mock.calls[0][0].dedupeKey).toBe("return-status:r1:approved");
  });

  it("uses the consignment id in the event key when the request has no id", async () => {
    const portal = booked();
    provider.listReturns.mockResolvedValue({ items: [{ externalId: null, consignmentId: "100", status: "approved" }], hasMore: false });
    Shipment.findOne.mockReturnValueOnce(q(portal));
    Shipment.findOneAndUpdate.mockReturnValueOnce(q({ ...portal, returnRequest: { externalId: null, status: "approved" } }));
    await svc.syncReturnRequests();
    expect(ShipmentEvent.create.mock.calls[0][0].dedupeKey).toBe("return-status:100:approved");
  });
});

describe("syncParcelStates", () => {
  const cancelRow = (over = {}) => ({ externalId: "1", consignmentId: "100", ...over });

  it("adopts the real id of a webhook-made request, merges what it had, and keeps a verified status", async () => {
    const existing = booked({ providerCancelRequest: { externalId: "507f1f77bcf86cd799439011", reasonId: "4", reason: "r0", note: "n0", verifyStatus: "pending", requestedAt: NOW } });
    provider.listCancelRequests.mockResolvedValue({ items: [cancelRow()], lastPage: 1 });
    provider.listParcels.mockResolvedValue({ items: [], lastPage: 1 });
    Shipment.findOne.mockReturnValueOnce(q(existing));
    Shipment.findOneAndUpdate.mockReturnValueOnce(q(existing));
    await svc.syncParcelStates({ now });
    const next = Shipment.findOneAndUpdate.mock.calls[0][1].$set.providerCancelRequest;
    expect(next).toMatchObject({ externalId: "1", reasonId: "4", reason: "r0", note: "n0", verifyStatus: "pending", requestedAt: NOW });
  });

  it("starts fresh for a different request, takes the row's fields and falls back to now", async () => {
    const existing = booked({ providerCancelRequest: { externalId: "9", verifyStatus: "closed" } });
    provider.listCancelRequests.mockResolvedValue({ items: [cancelRow({ reasonId: 7, reason: "x", note: "y", requestedAt: NOW, consignmentId: null }), cancelRow({ consignmentId: "100" })], lastPage: 1 });
    provider.listParcels.mockResolvedValue({ items: [], lastPage: 1 });
    Shipment.findOne.mockReturnValueOnce(q(existing)).mockReturnValueOnce(q(booked()));
    Shipment.findOneAndUpdate.mockReturnValue(q(existing));
    const out = await svc.syncParcelStates({ now });
    expect(out.cancelRequests).toBe(2);
    const first = Shipment.findOneAndUpdate.mock.calls[0][1].$set.providerCancelRequest;
    expect(first).toMatchObject({ reasonId: "7", reason: "x", note: "y", verifyStatus: "pending", requestedAt: NOW });
    const second = Shipment.findOneAndUpdate.mock.calls[1][1].$set.providerCancelRequest;
    expect(second).toMatchObject({ reasonId: null, reason: null, note: null, requestedAt: NOW });
  });

  it("closes an open request that is no longer listed, but only after reading to the last page", async () => {
    const gone = booked({ consignmentId: "201", providerCancelRequest: { externalId: "5", verifyStatus: "pending" } });
    const listed = booked({ providerCancelRequest: { externalId: "1", verifyStatus: "pending" } });
    const byConsignment = booked({ consignmentId: "100", providerCancelRequest: { externalId: "6", verifyStatus: "pending" } });
    const lost = booked({ consignmentId: "202", providerCancelRequest: { externalId: "7", verifyStatus: "pending" } });
    provider.listCancelRequests.mockResolvedValue({ items: [cancelRow()], lastPage: 1 });
    provider.listParcels.mockResolvedValue({ items: [], lastPage: 1 });
    Shipment.findOne.mockReturnValueOnce(q(null)).mockReturnValueOnce(q(null));
    Shipment.find.mockReturnValue(q([gone, listed, byConsignment, lost]));
    Shipment.updateOne.mockResolvedValueOnce({ modifiedCount: 1 }).mockResolvedValueOnce({ modifiedCount: 0 });
    const out = await svc.syncParcelStates({ now });
    expect(out).toMatchObject({ cancelRequests: 0, closed: 1 });
    expect(shipmentService.recordProviderSuccess).toHaveBeenCalledTimes(1);
    expect(shipmentService.notify).toHaveBeenCalledWith(expect.objectContaining({ providerCancelRequest: expect.objectContaining({ verifyStatus: "closed" }) }));
  });

  it("does not close anything when the listing was cut short", async () => {
    provider.listCancelRequests.mockResolvedValue({ items: [], lastPage: 9 });
    provider.listParcels.mockResolvedValue({ items: [], lastPage: 1 });
    const out = await svc.syncParcelStates({ now, maxPages: 2 });
    expect(out.closed).toBe(0);
    expect(Shipment.find).not.toHaveBeenCalled();
  });

  it("fills missing tracking codes once, skips rows without a code or a match, and pages each state", async () => {
    provider.listCancelRequests.mockResolvedValue({ items: [], lastPage: 1 });
    provider.listParcels
      .mockResolvedValueOnce({ items: [{ consignmentId: "1" }, { consignmentId: "2", trackingCode: "T2" }, { consignmentId: "3", trackingCode: "T3" }], lastPage: 2 })
      .mockResolvedValueOnce({ items: [], lastPage: 2 })
      .mockResolvedValueOnce({ items: [], lastPage: 1 });
    Shipment.findOneAndUpdate.mockReturnValueOnce(q(booked())).mockReturnValueOnce(q(null));
    Order.updateOne.mockResolvedValue({});
    const out = await svc.syncParcelStates({ now });
    expect(out.trackingCodes).toBe(1);
    expect(Order.updateOne).toHaveBeenCalledTimes(1);
    expect(provider.listParcels).toHaveBeenCalledTimes(3);
  });

  it("works with its default clock and page limit", async () => {
    provider.listCancelRequests.mockResolvedValue({ items: [], lastPage: 1 });
    provider.listParcels.mockResolvedValue({ items: [], lastPage: 1 });
    Shipment.find.mockReturnValue(q([]));
    await expect(svc.syncParcelStates()).resolves.toEqual({ cancelRequests: 0, closed: 0, trackingCodes: 0 });
  });
});
