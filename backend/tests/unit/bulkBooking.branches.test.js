// Branch coverage for bulkBooking.service: the failure-rate alert and the stopped-chunk cleanup,
// including their fixed warnings. The batch model, events and alerts are stubbed.
jest.mock("../../src/models/courierBatch.model", () => Object.assign({ findOneAndUpdate: jest.fn(), findById: jest.fn(), updateOne: jest.fn() }, { COUNT_OF: {} }));
jest.mock("../../src/models/order.model", () => ({}));
jest.mock("../../src/models/shipment.model", () => ({}));
jest.mock("../../src/queues/courier.queue", () => ({ enqueueBulkChunks: jest.fn() }));
jest.mock("../../src/service/couriers/courierEvents", () => ({ publishBatchProgress: jest.fn().mockResolvedValue() }));
jest.mock("../../src/service/couriers/courierIntegrationState.service", () => ({ setAlert: jest.fn().mockResolvedValue(true), clearAlert: jest.fn().mockResolvedValue(false) }));
jest.mock("../../src/service/couriers/shipment.service", () => ({}));

const CourierBatch = require("../../src/models/courierBatch.model");
const courierEvents = require("../../src/service/couriers/courierEvents");
const { setAlert, clearAlert } = require("../../src/service/couriers/courierIntegrationState.service");
const bulk = require("../../src/service/couriers/bulkBooking.service");

const lean = (v) => ({ lean: () => Promise.resolve(v) });
const NOW = new Date("2026-06-01T10:00:00Z");
const now = () => NOW;

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

describe("finishIfDone failure-rate alert", () => {
  it("raises the alert above a fifth failed, clears it otherwise, and defaults the provider", async () => {
    CourierBatch.findOneAndUpdate.mockReturnValueOnce(lean({ total: 5, counts: { failed: 3 } }));
    await bulk.finishIfDone("b1", { now });
    expect(setAlert).toHaveBeenCalledWith("steadfast", "BULK_FAILURE_RATE", { now: NOW });
    CourierBatch.findOneAndUpdate.mockReturnValueOnce(lean({ total: 5, provider: "pathao", counts: { failed: 1 } }));
    await bulk.finishIfDone("b1");
    expect(clearAlert).toHaveBeenCalledWith("pathao", "BULK_FAILURE_RATE");
    CourierBatch.findOneAndUpdate.mockReturnValueOnce(lean({ total: 0 }));
    await bulk.finishIfDone("b1", { now });
    expect(clearAlert).toHaveBeenCalledTimes(2);
  });

  it("returns null for a batch that is not done yet, and only warns when the alert write fails", async () => {
    CourierBatch.findOneAndUpdate.mockReturnValueOnce(lean(null));
    await expect(bulk.finishIfDone("b1", { now })).resolves.toBeNull();
    setAlert.mockRejectedValueOnce(new Error("secret://uri"));
    CourierBatch.findOneAndUpdate.mockReturnValueOnce(lean({ total: 2, counts: { failed: 2 } }));
    await expect(bulk.finishIfDone("b1", { now })).resolves.toMatchObject({ total: 2 });
    expect(console.warn).toHaveBeenCalledWith("[Courier:bulk] alert failed");
  });
});

describe("failChunkPending", () => {
  it("does nothing for a missing batch, fails the chunk's pending items and publishes", async () => {
    CourierBatch.findById.mockReturnValueOnce(lean(null));
    await expect(bulk.failChunkPending("b1", { chunk: 0 })).resolves.toBeUndefined();
    const batch = { _id: "b1", items: [{ chunk: 0, order: "o1", status: "pending" }, { chunk: 0, round: 1, order: "o2", status: "pending" }, { chunk: 1, order: "o3", status: "pending" }, { chunk: 0, order: "o4", status: "sending" }] };
    CourierBatch.findById.mockReturnValue(lean(batch));
    CourierBatch.updateOne.mockResolvedValue({});
    CourierBatch.findOneAndUpdate.mockReturnValue(lean(null));
    await bulk.failChunkPending("b1", { chunk: 0 }, { now });
    expect(courierEvents.publishBatchProgress).toHaveBeenCalled();
  });

  it("only warns, with fixed text, when anything throws", async () => {
    CourierBatch.findById.mockReturnValue({ lean: () => Promise.reject(new Error("secret://uri")) });
    await expect(bulk.failChunkPending("b1", { chunk: 0, round: 0 })).resolves.toBeUndefined();
    expect(console.warn).toHaveBeenCalledWith("[Courier:bulk] could not fail the stopped chunk batch=b1");
  });
});
