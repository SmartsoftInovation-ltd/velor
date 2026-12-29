// Branch coverage for courierIntegrationState.service: write failures are warnings, a duplicate-key
// race on an alert is fine, and the success write's "visible change" rule. The model is stubbed.
jest.mock("../../src/models/courierIntegrationState.model", () => ({ findOne: jest.fn(), updateOne: jest.fn(), findOneAndUpdate: jest.fn() }));
// A new store per push: publishHealth skips a health equal to the one it last sent for the same store
let mockTenant = 0;
jest.mock("../../src/tenancy/context", () => ({ getTenantId: () => `t${mockTenant}` }));
jest.mock("../../src/service/couriers/courierPauseStore", () => ({ createPauseStore: () => ({ getProviderSuspension: jest.fn().mockResolvedValue(null) }) }));
jest.mock("../../src/service/couriers/courierEvents", () => ({ publish: jest.fn().mockResolvedValue(), EVENTS: { INTEGRATION_STATUS: "x" }, integrationStatusPayload: jest.fn(() => ({})) }));

const State = require("../../src/models/courierIntegrationState.model");
const courierEvents = require("../../src/service/couriers/courierEvents");
const svc = require("../../src/service/couriers/courierIntegrationState.service");

const lean = (v) => ({ lean: () => Promise.resolve(v) });
const NOW = new Date("2026-06-01T10:00:00Z");

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, "warn").mockImplementation(() => {});
  State.findOne.mockReturnValue(lean(null));
  State.updateOne.mockResolvedValue({ modifiedCount: 1 });
  State.findOneAndUpdate.mockResolvedValue({});
});
afterEach(() => jest.restoreAllMocks());

describe("recordWebhook", () => {
  it("works with its defaults, and a failed write is only a fixed warning", async () => {
    const before = Date.now();
    await svc.recordWebhook("steadfast");
    // Unsigned by default: only lastWebhookAt is written, stamped with the real clock
    expect(State.updateOne).toHaveBeenCalledTimes(1);
    const [filter, update, opts] = State.updateOne.mock.calls[0];
    expect(filter).toEqual({ provider: "steadfast" });
    expect(opts).toEqual({ upsert: true });
    expect(Object.keys(update.$set)).toEqual(["lastWebhookAt"]);
    expect(update.$set.lastWebhookAt.getTime()).toBeGreaterThanOrEqual(before);
    expect(update.$set.lastWebhookAt.getTime()).toBeLessThanOrEqual(Date.now());
    State.findOne.mockReturnValue({ lean: () => Promise.reject(new Error("db")) });
    await expect(svc.recordWebhook("steadfast", { signed: true, now: NOW })).resolves.toBeUndefined();
    expect(console.warn).toHaveBeenCalledWith("[Courier:state] write failed");
  });
});

describe("publishHealth", () => {
  it("never throws when the push fails", async () => {
    courierEvents.publish.mockRejectedValueOnce(new Error("redis"));
    await expect(svc.publishHealth("steadfast")).resolves.toBeUndefined();
    expect(console.warn).toHaveBeenCalledWith("[Courier:events] publish failed");
  });
});

describe("setAlert and clearAlert", () => {
  it("refuses an unknown code, with the clock as default", async () => {
    await expect(svc.setAlert("steadfast", "NOPE")).resolves.toBe(false);
    await expect(svc.setAlert("steadfast", "NO_SUCCESS_2H")).resolves.toBe(true);
  });

  it("treats a duplicate-key race as already set, and any other failure as a warning", async () => {
    State.updateOne.mockRejectedValueOnce({ code: 11000 });
    await expect(svc.setAlert("steadfast", "NO_SUCCESS_2H", { now: NOW })).resolves.toBe(false);
    State.updateOne.mockRejectedValueOnce(new Error("db"));
    await expect(svc.setAlert("steadfast", "NO_SUCCESS_2H", { now: NOW })).resolves.toBe(false);
    State.updateOne.mockRejectedValueOnce(null);
    await expect(svc.setAlert("steadfast", "NO_SUCCESS_2H", { now: NOW })).resolves.toBe(false);
    expect(console.warn).toHaveBeenCalledWith("[Courier:state] write failed");
  });

  it("an upsert counts as raised; clearing reports false on a failed write or nothing to clear", async () => {
    State.updateOne.mockResolvedValueOnce({ modifiedCount: 0, upsertedCount: 1 });
    await expect(svc.setAlert("steadfast", "NO_SUCCESS_2H")).resolves.toBe(true);
    State.updateOne.mockResolvedValueOnce({ modifiedCount: 0 });
    await expect(svc.clearAlert("steadfast", "NO_SUCCESS_2H")).resolves.toBe(false);
    State.updateOne.mockRejectedValueOnce(new Error("db"));
    await expect(svc.clearAlert("steadfast", "NO_SUCCESS_2H")).resolves.toBe(false);
    State.updateOne.mockResolvedValueOnce({ modifiedCount: 1 });
    await expect(svc.clearAlert("steadfast", "NO_SUCCESS_2H")).resolves.toBe(true);
  });
});

describe("recordSuccess pushes only a visible change", () => {
  const push = async (state) => {
    mockTenant += 1;
    courierEvents.publish.mockClear();
    State.findOne.mockReturnValue(lean(state));
    await svc.recordSuccess("steadfast", { now: NOW });
    return courierEvents.publish.mock.calls.length;
  };
  const OLD = new Date(NOW.getTime() - 3600000);

  it("pushes when there was no state, an alert, a non-ok status, a lifted pause or a pause reason", async () => {
    expect(await push(null)).toBe(1);
    expect(await push({ authStatus: "ok", lastSuccessAt: OLD, alerts: [{ code: "NO_SUCCESS_2H" }] })).toBe(1);
    expect(await push({ authStatus: "failed", lastSuccessAt: OLD })).toBe(1);
    expect(await push({ authStatus: "ok", lastSuccessAt: OLD, pausedUntil: OLD })).toBe(1);
    expect(await push({ authStatus: "ok", lastSuccessAt: OLD, pauseReason: "lockout" })).toBe(1);
  });

  it("stays quiet for a healthy ok -> ok write, and for a manual pause that a success may not lift", async () => {
    expect(await push({ authStatus: "ok", lastSuccessAt: OLD })).toBe(0);
    expect(await push({ authStatus: "ok", lastSuccessAt: OLD, pauseReason: "manual", pausedUntil: OLD })).toBe(0);
  });

  it("is debounced inside half a minute, and a failed write only warns", async () => {
    expect(await push({ authStatus: "ok", lastSuccessAt: new Date(NOW.getTime() - 1000) })).toBe(0);
    // Debounced: read once, nothing written
    expect(State.findOne).toHaveBeenCalledTimes(1);
    expect(State.updateOne).not.toHaveBeenCalled();
    expect(State.findOneAndUpdate).not.toHaveBeenCalled();
    State.findOne.mockReturnValue({ lean: () => Promise.reject(new Error("db")) });
    await expect(svc.recordSuccess("steadfast")).resolves.toBeUndefined();
    expect(State.updateOne).not.toHaveBeenCalled();
    expect(console.warn).toHaveBeenCalledWith("[Courier:state] write failed");
  });

  it("writes the full success set, and pulls NO_SUCCESS_2H in the same write", async () => {
    State.findOne.mockReturnValue(lean({ authStatus: "failed", lastSuccessAt: null, pauseReason: "auth", alerts: [{ code: "NO_SUCCESS_2H" }] }));
    await svc.recordSuccess("steadfast", { now: NOW });
    expect(State.updateOne).toHaveBeenCalledWith(
      { provider: "steadfast" },
      {
        $set: { authStatus: "ok", lastSuccessAt: NOW, consecutiveFailures: 0, lastError: null, pausedUntil: null, pauseReason: null },
        $pull: { alerts: { code: "NO_SUCCESS_2H" } },
      },
      { upsert: true },
    );
  });
});
