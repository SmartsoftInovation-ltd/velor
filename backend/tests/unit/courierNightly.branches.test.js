// Branch coverage for courierNightly.job: default arguments, a store that cannot be called, and a
// stale marking that reports no count. Every collaborator is stubbed.
jest.mock("node-cron", () => ({ schedule: jest.fn() }));
jest.mock("../../src/models/shipment.model", () => ({ updateMany: jest.fn(), find: jest.fn(), FINAL_STATUSES: ["delivered"] }));
jest.mock("../../src/tenancy/context", () => ({ runForTenant: jest.fn((id, fn) => fn()) }));
jest.mock("../../src/queues/courier.queue", () => ({ enqueueTenantSync: jest.fn(), enqueuePayoutsSync: jest.fn(), enqueueTracking: jest.fn(), dhakaDaySlot: jest.fn(() => "2026-06-01") }));
jest.mock("../../src/service/couriers/courierIntegrationState.service", () => ({ getState: jest.fn() }));
jest.mock("../../src/jobs/cronLock", () => ({ acquireCronLock: jest.fn() }));
jest.mock("../../src/jobs/courierPollScheduler.job", () => ({ callsAllowed: jest.fn(), pollEligibleTenants: jest.fn(), PROVIDERS: ["steadfast", "pathao"] }));

const cron = require("node-cron");
const Shipment = require("../../src/models/shipment.model");
const queue = require("../../src/queues/courier.queue");
const { getState } = require("../../src/service/couriers/courierIntegrationState.service");
const { acquireCronLock } = require("../../src/jobs/cronLock");
const { callsAllowed, pollEligibleTenants } = require("../../src/jobs/courierPollScheduler.job");
const nightly = require("../../src/jobs/courierNightly.job");

const moving = (rows) => ({ sort: () => ({ limit: () => ({ select: () => ({ lean: () => Promise.resolve(rows) }) }) }) });

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, "log").mockImplementation(() => {});
  jest.spyOn(console, "warn").mockImplementation(() => {});
  acquireCronLock.mockResolvedValue(true);
  pollEligibleTenants.mockResolvedValue(["t1"]);
  callsAllowed.mockReturnValue(true);
  getState.mockResolvedValue(null);
  Shipment.find.mockReturnValue(moving([{ _id: "s1" }]));
});
afterEach(() => { jest.restoreAllMocks(); delete process.env.COURIER_NIGHTLY_CRON; });

describe("runCourierNightly", () => {
  it("runs with every default, counts a missing modifiedCount as zero, and queues the syncs and tracking", async () => {
    Shipment.updateMany.mockResolvedValue({});
    await expect(nightly.runCourierNightly()).resolves.toEqual({ result: "done", tenants: 1, stale: 0 });
    expect(acquireCronLock).toHaveBeenCalledWith(nightly.LOCK_KEY, nightly.LOCK_SECONDS, undefined);
    expect(queue.enqueueTenantSync).toHaveBeenCalledTimes(2);
    expect(queue.enqueuePayoutsSync).toHaveBeenCalledTimes(1);
    expect(queue.enqueueTracking).toHaveBeenCalledTimes(1);
  });

  it("passes a given redis to the lock, and answers locked when another replica holds it", async () => {
    const redis = {};
    acquireCronLock.mockResolvedValue(false);
    await expect(nightly.runCourierNightly({ redis })).resolves.toEqual({ result: "locked", tenants: 0, stale: 0 });
    expect(acquireCronLock).toHaveBeenCalledWith(nightly.LOCK_KEY, nightly.LOCK_SECONDS, { redis });
  });

  it("marks stale parcels but calls nothing for a store that may not be called", async () => {
    Shipment.updateMany.mockResolvedValue({ modifiedCount: 3 });
    callsAllowed.mockReturnValue(false);
    const enqueue = { tenantSync: jest.fn(), payouts: jest.fn(), tracking: jest.fn() };
    await expect(nightly.runCourierNightly({ now: new Date("2026-06-01T00:00:00Z"), enqueue })).resolves.toEqual({ result: "done", tenants: 0, stale: 3 });
    expect(enqueue.tenantSync).not.toHaveBeenCalled();
  });

  it("keeps going when the tenant list or one store fails, with fixed log text", async () => {
    pollEligibleTenants.mockRejectedValue(new Error("secret://uri"));
    await expect(nightly.runCourierNightly()).resolves.toMatchObject({ tenants: 0 });
    pollEligibleTenants.mockResolvedValue(["t1"]);
    Shipment.updateMany.mockRejectedValue(new Error("secret://uri"));
    await expect(nightly.runCourierNightly()).resolves.toMatchObject({ tenants: 0 });
    for (const call of console.warn.mock.calls) expect(JSON.stringify(call)).not.toContain("secret");
  });
});

describe("scheduleCourierNightly", () => {
  it("schedules the default expression, a configured one, and nothing when off", () => {
    nightly.scheduleCourierNightly();
    expect(cron.schedule).toHaveBeenCalledWith("30 2 * * *", expect.any(Function), { timezone: "Asia/Dhaka" });
    process.env.COURIER_NIGHTLY_CRON = "0 1 * * *";
    nightly.scheduleCourierNightly();
    expect(cron.schedule.mock.calls[1][0]).toBe("0 1 * * *");
    cron.schedule.mock.calls[1][1]();
    process.env.COURIER_NIGHTLY_CRON = "off";
    nightly.scheduleCourierNightly();
    expect(cron.schedule).toHaveBeenCalledTimes(2);
  });
});
