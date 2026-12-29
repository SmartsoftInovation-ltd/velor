// More branch coverage for shipmentSync.service: poll cadence defaults, return-progress edges,
// the poll's deferral and slot handling, and the tracking fetch's guards. Collaborators are stubbed.
jest.mock("../../src/config/redis.config", () => require("../mocks/redisCache"));
jest.mock("../../src/service/couriers/courierOrderStatus", () => ({ applyAutoStatus: jest.fn().mockResolvedValue({ result: "off" }) }));

const mongoose = require("mongoose");
const Shipment = require("../../src/models/shipment.model");
const ShipmentEvent = require("../../src/models/shipmentEvent.model");
const shipmentService = require("../../src/service/couriers/shipment.service");
const integrationState = require("../../src/service/couriers/courierIntegrationState.service");
const { customError } = require("../../src/lib/CustomError");
const sync = require("../../src/service/couriers/shipmentSync.service");

const lean = (value) => ({ lean: () => Promise.resolve(value) });
const NOW = new Date("2026-06-01T10:00:00Z");
const now = () => NOW;
const oid = () => new mongoose.Types.ObjectId();
const ship = (over = {}) => ({ _id: oid(), order: oid(), status: "booked", providerStatus: "in_review", consignmentId: "100", invoice: "I-1", active: true, ...over });
// The real Steadfast provider (capabilities, mapStatus, label) with its calls stubbed: since P4
// the sync reads statusSource and the mapper from the loaded provider
const { steadfastProvider } = require("../../src/service/couriers/providers/steadfast/steadfastProvider");
const provider = Object.assign(Object.create(steadfastProvider), { getStatus: jest.fn(), getReturnProgress: jest.fn(), getTracking: jest.fn() });

beforeEach(() => {
  jest.restoreAllMocks();
  jest.clearAllMocks();
  jest.spyOn(console, "warn").mockImplementation(() => {});
  jest.spyOn(shipmentService, "loadContext").mockResolvedValue({ ctx: {}, provider });
  jest.spyOn(shipmentService, "providerCtx").mockReturnValue({});
  jest.spyOn(shipmentService, "notify").mockResolvedValue();
  jest.spyOn(integrationState, "assertCanCall").mockResolvedValue();
  jest.spyOn(integrationState, "getState").mockResolvedValue({ lastSignedWebhookAt: null });
  jest.spyOn(Shipment, "updateOne").mockResolvedValue({});
  jest.spyOn(ShipmentEvent, "insertMany").mockResolvedValue([]);
});
afterAll(() => jest.restoreAllMocks());

describe("nextPollAt", () => {
  it("works with its defaults and falls back to the in-transit cadence for an unlisted status", () => {
    const out = sync.nextPollAt({ status: "mystery" });
    expect(out.stale).toBe(false);
    expect(out.at.getTime() - Date.now()).toBeGreaterThan(59 * 60000);
    expect(sync.nextPollAt({ status: "delivered", sync: {} }, { now: NOW }).at).toBeInstanceOf(Date);
  });
});

describe("applyProviderStatus return progress", () => {
  const returning = { providerStatus: "cancelled_return_proccessing" };

  it("is unchanged when the return stage is the one already stored, even with no stored status", async () => {
    const s = ship({ status: "cancelled", providerStatus: null });
    jest.spyOn(Shipment, "findOneAndUpdate").mockReturnValue(lean({ ...s, providerStatus: "cancelled_return_proccessing" }));
    const out = await sync.applyProviderStatus(s, { providerStatus: "cancelled_return_proccessing", now });
    expect(out.result).toBe("return_progress");
    const same = ship({ status: "cancelled", providerStatus: "cancelled_return_proccessing" });
    await expect(sync.applyProviderStatus(same, returning)).resolves.toMatchObject({ result: "unchanged", changed: false });
  });

  it("returns the fresh row when a concurrent change beat the return-stage write", async () => {
    const s = ship({ status: "cancelled", providerStatus: "cancelled" });
    jest.spyOn(Shipment, "findOneAndUpdate").mockReturnValue(lean(null));
    jest.spyOn(Shipment, "findById").mockReturnValue(lean(null));
    await expect(sync.applyProviderStatus(s, returning)).resolves.toMatchObject({ shipment: s, changed: false });
  });
});

describe("syncShipment", () => {
  const poll = (s, opts) => {
    jest.spyOn(Shipment, "findById").mockReturnValueOnce(lean(s));
    return sync.syncShipment(s._id, { now, ...opts });
  };

  it("defers when Steadfast answers with an account error, and fails (with a retry) on any other", async () => {
    const s = ship();
    // The claim, and the failure count read back after its $inc (S6-T3 backoff)
    jest.spyOn(Shipment, "findOneAndUpdate").mockReturnValue(lean({ ...s, sync: { failures: 1 } }));
    provider.getStatus.mockRejectedValueOnce(new customError("locked", 502, "COURIER_RATE_LIMITED"));
    await expect(poll(s)).resolves.toMatchObject({ result: "deferred" });
    provider.getStatus.mockRejectedValueOnce(new customError("odd", 500, "SOMETHING_ELSE"));
    await expect(poll(s)).resolves.toMatchObject({ result: "failed" });
    provider.getStatus.mockRejectedValueOnce(new Error("network"));
    await expect(poll(s)).resolves.toMatchObject({ result: "failed" });
  });

  it("S6-T3 fix: a parcel deleted between the claim and a failed read is failed with nothing scheduled", async () => {
    const s = ship();
    // The claim finds the parcel; the failure count read back finds nothing
    jest.spyOn(Shipment, "findOneAndUpdate").mockReturnValueOnce(lean(s)).mockReturnValueOnce(lean(null));
    provider.getStatus.mockRejectedValueOnce(new Error("network"));
    await expect(poll(s)).resolves.toMatchObject({ result: "failed" });
    const scheduled = Shipment.updateOne.mock.calls.filter((c) => c[1]?.$set?.["sync.nextPollAt"]);
    expect(scheduled).toHaveLength(0);
  });

  it("skips quietly when the slot is lost to a run that has since vanished, or never polled", async () => {
    const s = ship();
    jest.spyOn(Shipment, "findOneAndUpdate").mockReturnValue(lean(null));
    jest.spyOn(Shipment, "findById").mockReturnValueOnce(lean(s)).mockReturnValueOnce(lean(null)).mockReturnValueOnce(lean(s)).mockReturnValueOnce(lean(s));
    await expect(sync.syncShipment(s._id, { now })).resolves.toMatchObject({ result: "skipped", shipment: s });
    const out = await sync.syncShipment(s._id, { now });
    expect(out).toMatchObject({ result: "skipped", shipment: s });
  });

  it("does not wait on Redis when the caller already knows the webhook is healthy, and reads the state otherwise", async () => {
    const s = ship();
    jest.spyOn(Shipment, "findOneAndUpdate").mockReturnValue(lean(s));
    provider.getStatus.mockResolvedValue({ providerStatus: "in_review" });
    jest.spyOn(Shipment, "findById").mockReturnValueOnce(lean(s)).mockReturnValueOnce(lean(null));
    await expect(sync.syncShipment(s._id, { now, webhookHealthy: true })).resolves.toMatchObject({ result: "unchanged", shipment: s });
    expect(integrationState.getState).not.toHaveBeenCalled();
    integrationState.getState.mockResolvedValue({ lastSignedWebhookAt: new Date(NOW.getTime() - 1000) });
    jest.spyOn(Shipment, "findById").mockReturnValueOnce(lean(s)).mockReturnValueOnce(lean(s));
    await sync.syncShipment(s._id, { now });
    expect(integrationState.getState).toHaveBeenCalledTimes(1);
  });
});

describe("refreshTracking", () => {
  it("skips an unknown or non-refreshable shipment", async () => {
    jest.spyOn(Shipment, "findById").mockReturnValueOnce(lean(null)).mockReturnValueOnce(lean(ship({ status: "failed", active: false })));
    await expect(sync.refreshTracking("x")).resolves.toEqual({ result: "skipped", eventsAdded: 0 });
    await expect(sync.refreshTracking("x")).resolves.toEqual({ result: "skipped", eventsAdded: 0 });
  });

  it("defers on a coded context error, and rethrows an unexpected one", async () => {
    jest.spyOn(Shipment, "findById").mockReturnValue(lean(ship()));
    integrationState.assertCanCall.mockRejectedValueOnce(new customError("paused", 503, "COURIER_PAUSED"));
    await expect(sync.refreshTracking("x", { now })).resolves.toEqual({ result: "deferred", eventsAdded: 0 });
    integrationState.assertCanCall.mockRejectedValueOnce(new customError("no code", 500));
    await expect(sync.refreshTracking("x", { now })).rejects.toThrow("no code");
    integrationState.assertCanCall.mockRejectedValueOnce(new Error("db"));
    await expect(sync.refreshTracking("x", { now })).rejects.toThrow("db");
  });

  it("defers on an account error from the read, rethrows any other, and adds nothing for no rows", async () => {
    jest.spyOn(Shipment, "findById").mockReturnValue(lean(ship()));
    provider.getTracking.mockRejectedValueOnce(new customError("locked", 502, "COURIER_SUSPENDED"));
    await expect(sync.refreshTracking("x", { now })).resolves.toEqual({ result: "deferred", eventsAdded: 0 });
    provider.getTracking.mockRejectedValueOnce(new Error("network"));
    await expect(sync.refreshTracking("x", { now })).rejects.toThrow("network");
    provider.getTracking.mockRejectedValueOnce(new customError("other", 500, "NOT_AN_ACCOUNT_CODE"));
    await expect(sync.refreshTracking("x", { now })).rejects.toThrow("other");
    provider.getTracking.mockResolvedValueOnce([]);
    await expect(sync.refreshTracking("x")).resolves.toEqual({ result: "done", eventsAdded: 0 });
    expect(shipmentService.notify).not.toHaveBeenCalled();
  });
});
