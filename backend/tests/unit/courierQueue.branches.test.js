// Branch coverage for courier.queue: the tenant-less paths, failures reported as false, the enqueue
// timeout and the argument defaults. BullMQ, Redis and the tenant context are stubbed.
const mockAdd = jest.fn();
let mockTenant = "t1";
jest.mock("bullmq", () => ({ Queue: jest.fn(() => ({ add: (...a) => mockAdd(...a) })) }));
jest.mock("@/config/redis.config", () => ({ connection: {} }));
jest.mock("@/tenancy/queue", () => ({ tenantAwareQueue: (q) => q }));
jest.mock("@/tenancy/context", () => ({ getTenantId: () => mockTenant, runForTenant: (id, fn) => fn() }));
jest.mock("@/models/shipment.model", () => ({ updateOne: jest.fn().mockResolvedValue({}), FINAL_STATUSES: ["delivered"] }));

const Shipment = require("@/models/shipment.model");
const queue = require("../../src/queues/courier.queue");

const SHIP = { _id: "s1" };
const NOW = new Date("2026-06-01T10:00:00Z");

beforeEach(() => {
  jest.clearAllMocks();
  mockTenant = "t1";
  mockAdd.mockResolvedValue({});
  jest.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

describe("bulk chunks", () => {
  it("treats a missing round as 0, refuses a job without a tenant", async () => {
    await queue.enqueueBulkChunks({ _id: "b1", items: [{ chunk: 1 }, { chunk: 1, round: 0 }, { chunk: 2, round: 1 }] }, 0);
    expect(mockAdd).toHaveBeenCalledTimes(1);
    mockTenant = null;
    await expect(queue.enqueueBulkChunks({ _id: "b1", items: [] }, 0)).rejects.toThrow("need a tenant");
  });
});

describe("best-effort enqueues", () => {
  it("run without a tenant context, and report false with a fixed warning when the add fails", async () => {
    mockTenant = null;
    await expect(queue.scheduleReconcile(SHIP)).resolves.toBe(true);
    await expect(queue.scheduleReconcile(SHIP, { delayMs: 1000, now: () => NOW })).resolves.toBe(true);
    await expect(queue.enqueueSync(SHIP, { now: () => NOW })).resolves.toBe(true);
    await expect(queue.enqueueTracking(SHIP)).resolves.toBe(true);
    mockAdd.mockRejectedValue(new Error("secret://uri"));
    await expect(queue.scheduleReconcile(SHIP)).resolves.toBe(false);
    await expect(queue.enqueueSync(SHIP)).resolves.toBe(false);
    await expect(queue.enqueueTracking(SHIP, { now: () => NOW })).resolves.toBe(false);
    await expect(queue.enqueueTracking(undefined)).resolves.toBe(false);
    for (const c of console.warn.mock.calls) expect(JSON.stringify(c)).not.toContain("secret");
    expect(Shipment.updateOne).toHaveBeenCalled();
  });

  it("uses the shipment's own tenant when it has one", async () => {
    await expect(queue.enqueueSync({ ...SHIP, tenantId: "t9" })).resolves.toBe(true);
    await expect(queue.enqueueTracking({ ...SHIP, tenantId: "t9" })).resolves.toBe(true);
    await expect(queue.scheduleReconcile({ ...SHIP, tenantId: "t9", reconcile: { tries: 2 } })).resolves.toBe(true);
  });
});

describe("enqueueWebhook", () => {
  it("queues in the event's tenant or the current one, or none", async () => {
    await expect(queue.enqueueWebhook({ _id: "e1", tenantId: "t2" })).resolves.toBe(true);
    await expect(queue.enqueueWebhook({ _id: "e1" })).resolves.toBe(true);
    mockTenant = null;
    await expect(queue.enqueueWebhook({ _id: "e1" })).resolves.toBe(true);
    await expect(queue.enqueueWebhook(undefined)).resolves.toBe(false);
  });

  it("gives up after the timeout and survives a late rejection", async () => {
    let reject;
    mockAdd.mockReturnValue(new Promise((_, r) => { reject = r; }));
    await expect(queue.enqueueWebhook({ _id: "e1" }, { timeoutMs: 5 })).resolves.toBe(false);
    reject(new Error("late"));
    mockAdd.mockRejectedValue(new Error("down"));
    await expect(queue.enqueueWebhook({ _id: "e2" })).resolves.toBe(false);
  });
});

describe("enqueueTenantSync", () => {
  it("queues one job per slot with the default slot and tenant", async () => {
    await expect(queue.enqueueTenantSync("returns-sync")).resolves.toBe(true);
    expect(mockAdd.mock.calls[0][2].jobId).toBe(`returns-sync-t1-${queue.dhakaDaySlot()}`);
    await expect(queue.enqueuePayoutsSync()).resolves.toBe(true);
    await expect(queue.enqueuePayoutsSync({ slot: "hook-1", tenantId: "t3" })).resolves.toBe(true);
    expect(mockAdd.mock.calls[2][2].jobId).toBe("payouts-sync-t3-hook-1");
  });

  it("is false without a tenant, and false with a fixed warning when the add fails", async () => {
    mockTenant = null;
    await expect(queue.enqueueTenantSync("returns-sync")).resolves.toBe(false);
    await expect(queue.enqueueTenantSync("returns-sync", { tenantId: null })).resolves.toBe(false);
    mockTenant = "t1";
    mockAdd.mockRejectedValue(new Error("secret://uri"));
    await expect(queue.enqueueTenantSync("returns-sync")).resolves.toBe(false);
    expect(console.warn).toHaveBeenCalledWith("[Courier:queue] returns-sync enqueue failed");
  });
});

describe("dhakaDaySlot", () => {
  it("turns UTC evening into the next Dhaka day, and defaults to now", () => {
    expect(queue.dhakaDaySlot(new Date("2026-06-01T20:00:00Z"))).toBe("20260602");
    expect(queue.dhakaDaySlot()).toMatch(/^\d{8}$/);
  });
});
