const mongoose = require("mongoose");
const { connectTestDb, clearTestDb, disconnectTestDb } = require("../helpers/db");
const { runForTenant } = require("../../src/tenancy/context");
const CourierApiLog = require("../../src/models/courierApiLog.model");
const { TEST_KEYS, loadFixture } = require("../fixtures/steadfast");
const { MAX_BODY_CHARS, clip, recordCall, createCallRecorder } = require("../../src/service/couriers/courierApiLog.service");

const A = new mongoose.Types.ObjectId();
const B = new mongoose.Types.ObjectId();
const inA = (fn) => runForTenant(A, fn);

const entry = (over = {}) => ({
  provider: "steadfast",
  operation: "create_order",
  method: "POST",
  path: "/create_order",
  params: null,
  request: { ...loadFixture("create_order.request").body },
  response: loadFixture("create_order.success").body,
  httpStatus: 200,
  ok: true,
  durationMs: 42,
  errorCode: null,
  attempt: 1,
  ...over,
});

describe("courierApiLog.service", () => {
  beforeAll(async () => {
    await connectTestDb();
    await CourierApiLog.init();
  });
  afterEach(async () => {
    jest.restoreAllMocks();
    await clearTestDb();
  });
  afterAll(disconnectTestDb);

  it("7. stores one redacted document in the caller's tenant", async () => {
    const shipmentId = new mongoose.Types.ObjectId();
    await inA(() => recordCall(entry(), { shipmentId }));
    const docs = await CourierApiLog.collection.find({}).toArray();
    expect(docs).toHaveLength(1);
    expect(String(docs[0].tenantId)).toBe(String(A));
    expect(String(docs[0].shipment)).toBe(String(shipmentId));
    expect(docs[0].request.body.recipient_phone).toBe("01*******78");
    const json = JSON.stringify(docs[0]);
    expect(json).not.toMatch(/api-key|secret-key/i);
    expect(json).not.toContain(TEST_KEYS.apiKey);
    expect(json).not.toContain(TEST_KEYS.secretKey);
  });

  it("8. clips a 20 KB body to an 8192-character preview", async () => {
    const big = { blob: "x".repeat(20 * 1024) };
    await inA(() => recordCall(entry({ response: big })));
    const doc = await CourierApiLog.collection.findOne({});
    expect(doc.response.truncated).toBe(true);
    expect(doc.response.preview).toHaveLength(MAX_BODY_CHARS);
    expect(MAX_BODY_CHARS).toBe(8192);
  });

  it("9. never throws when the write fails", async () => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    jest.spyOn(CourierApiLog, "create").mockRejectedValue(new Error("db down"));
    await expect(inA(() => recordCall(entry()))).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith("[Courier:apilog] write failed");
  });

  it("10. clip(undefined) is null", () => {
    expect(clip(undefined)).toBeNull();
  });

  it("createCallRecorder binds the shipment and batch", async () => {
    const batchId = new mongoose.Types.ObjectId();
    await inA(() => createCallRecorder({ batchId })(entry()));
    const doc = await CourierApiLog.collection.findOne({});
    expect(String(doc.batch)).toBe(String(batchId));
    expect(doc.shipment).toBeNull();
    expect(String(doc.tenantId)).not.toBe(String(B));
  });

  it("createCallRecorder with no binding, or only a shipment, leaves the batch empty", async () => {
    const shipmentId = new mongoose.Types.ObjectId();
    await inA(() => createCallRecorder()(entry()));
    await inA(() => createCallRecorder({ shipmentId })(entry()));
    const docs = await CourierApiLog.collection.find({}).toArray();
    expect(docs).toHaveLength(2);
    expect(docs.every((d) => d.batch === null)).toBe(true);
    expect(docs.map((d) => (d.shipment ? String(d.shipment) : null)).sort()).toEqual([String(shipmentId), null].sort());
  });
});
