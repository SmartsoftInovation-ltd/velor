// Branch coverage for courierLogs.service: masking edges and the filter and shaping defaults of listLogs.
// The models are stubbed, so no database is needed.
jest.mock("../../src/models/courierApiLog.model", () => ({ find: jest.fn() }));
jest.mock("../../src/models/courierWebhookEvent.model", () => ({ find: jest.fn() }));

const mongoose = require("mongoose");
const CourierApiLog = require("../../src/models/courierApiLog.model");
const CourierWebhookEvent = require("../../src/models/courierWebhookEvent.model");
const { maskBody, listLogs } = require("../../src/service/couriers/courierLogs.service");

const chain = (rows) => {
  const q = { sort: jest.fn(() => q), limit: jest.fn(() => q), populate: jest.fn(() => q), lean: jest.fn().mockResolvedValue(rows) };
  return q;
};
const id = () => new mongoose.Types.ObjectId();

describe("maskBody edges", () => {
  it("keeps null, undefined and scalars, and cuts a deep body", () => {
    expect(maskBody(null)).toBeNull();
    expect(maskBody(undefined)).toBeNull();
    expect(maskBody(5)).toBe(5);
    const when = new Date();
    expect(maskBody(when)).toBe(when);
    let deep = { v: 1 };
    for (let i = 0; i < 12; i += 1) deep = { n: deep };
    expect(JSON.stringify(maskBody(deep))).toContain("[depth]");
  });

  it("hides a top-level string whole (raw or JSON text) and leaves nested strings alone", () => {
    expect(maskBody("01712345678")).toBe("<redacted>");
    expect(maskBody('{"phone":"01712345678"}')).toBe("<redacted>");
    expect(maskBody({ note: "ok", list: ["a"] })).toEqual({ note: "ok", list: ["a"] });
  });

  it("hides every value under `values`, whatever its shape", () => {
    expect(maskBody({ values: ["a", "b"] })).toEqual({ values: ["<redacted>", "<redacted>"] });
    expect(maskBody({ values: { x: "1" } })).toEqual({ values: { x: "<redacted>" } });
    expect(maskBody({ values: "text" })).toEqual({ values: "<redacted>" });
  });

  it("copies a document through its toObject and masks personal and secret keys", () => {
    const doc = { toObject: () => ({ phone: "017", note: "ok", apiKey: "k" }) };
    expect(maskBody(doc)).toEqual({ phone: "<redacted>", note: "ok", apiKey: "<redacted>" });
  });
});

describe("listLogs", () => {
  beforeEach(() => jest.clearAllMocks());

  it("defaults to the API log, an empty filter and 50 rows, and shapes a bare row", async () => {
    const q = chain([{ _id: id(), operation: "status", ok: true }]);
    CourierApiLog.find.mockReturnValue(q);
    const out = await listLogs();
    expect(CourierApiLog.find).toHaveBeenCalledWith({});
    expect(q.limit).toHaveBeenCalledWith(51);
    expect(out.nextCursor).toBeNull();
    expect(out.items[0]).toMatchObject({ method: null, path: null, httpStatus: null, durationMs: null, shipmentId: null, invoice: null, request: null, response: null });
  });

  it("filters an API log by ok, a one-sided range, a shipment and a cursor, and pages", async () => {
    const rows = [{ _id: id(), operation: "a", ok: false, shipment: { _id: id(), invoice: "I-1" }, errorCode: "X" }, { _id: id(), operation: "b", ok: false }];
    CourierApiLog.find.mockReturnValue(chain(rows));
    const shipmentId = String(id());
    const cursor = String(id());
    const out = await listLogs({ ok: false, from: "2026-01-01", shipmentId, cursor, limit: 1 });
    const filter = CourierApiLog.find.mock.calls[0][0];
    expect(filter.$and).toHaveLength(4);
    expect(filter.$and[1]).toEqual({ createdAt: { $gte: new Date("2026-01-01") } });
    expect(out.items).toHaveLength(1);
    expect(out.items[0].invoice).toBe("I-1");
    expect(out.nextCursor).toBe(String(rows[0]._id));

    CourierApiLog.find.mockReturnValue(chain([]));
    await listLogs({ to: "2026-02-01" });
    expect(CourierApiLog.find.mock.calls[1][0].$and[0]).toEqual({ createdAt: { $lte: new Date("2026-02-01") } });
  });

  it("reads the webhook log with authOk, receivedAt, nulls for a bare row, and the body only when allowed", async () => {
    CourierWebhookEvent.find.mockReturnValue(chain([{ _id: id(), receivedAt: new Date(), body: { phone: "017", note: "n" } }]));
    const hidden = await listLogs({ type: "webhook", ok: true, from: "2026-01-01", to: "2026-02-01" });
    expect(CourierWebhookEvent.find.mock.calls[0][0].$and).toEqual([{ authOk: true }, { receivedAt: { $gte: new Date("2026-01-01"), $lte: new Date("2026-02-01") } }]);
    expect(hidden.items[0]).toMatchObject({ authOk: null, signatureOk: null, result: null, shipmentId: null, body: null });
    expect(hidden.items[0].parsed).toEqual({ notificationType: null, consignmentId: null, invoice: null, status: null, updatedAt: null });

    CourierWebhookEvent.find.mockReturnValue(chain([{ _id: id(), receivedAt: new Date(), authOk: true, signatureOk: true, result: "ok", parsed: { notificationType: "delivery_status", consignmentId: "1", invoice: "I", status: "delivered", updatedAt: new Date() }, body: { phone: "017", note: "n" } }]));
    const shown = await listLogs({ type: "webhook" }, { canSeeBody: true });
    expect(shown.items[0].body).toEqual({ phone: "<redacted>", note: "n" });
    expect(shown.items[0].parsed.status).toBe("delivered");
  });
});
