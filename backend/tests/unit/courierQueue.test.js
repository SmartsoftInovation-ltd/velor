// Sprint 3 Task 9: the await-webhook job of an uncertain booking whose courier cannot look an
// invoice up (Pathao). BullMQ, Redis and the tenant context are stubbed.
const mockAdd = jest.fn();
let mockTenant = "t1";
jest.mock("bullmq", () => ({ Queue: jest.fn(() => ({ add: (...a) => mockAdd(...a) })) }));
jest.mock("@/config/redis.config", () => ({ connection: {} }));
jest.mock("@/tenancy/queue", () => ({ tenantAwareQueue: (q) => q }));
jest.mock("@/tenancy/context", () => ({ getTenantId: () => mockTenant, runForTenant: (id, fn) => fn() }));
jest.mock("@/models/shipment.model", () => ({ updateOne: jest.fn().mockResolvedValue({}), FINAL_STATUSES: ["delivered"] }));

const Shipment = require("@/models/shipment.model");
const queue = require("../../src/queues/courier.queue");

const NOW = new Date("2026-06-01T10:00:00Z");
const SHIP = { _id: "s1" };

beforeEach(() => {
  jest.clearAllMocks();
  mockTenant = "t1";
  mockAdd.mockResolvedValue({});
  jest.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

describe("scheduleAwaitWebhook", () => {
  it("adds one delayed await-webhook job named by shipment and due minute, ids only", async () => {
    await expect(queue.scheduleAwaitWebhook(SHIP, { delayMs: 30 * 60000, now: () => NOW })).resolves.toBe(true);
    expect(mockAdd).toHaveBeenCalledTimes(1);
    const [name, data, opts] = mockAdd.mock.calls[0];
    expect(name).toBe("await-webhook");
    expect(data).toEqual({ shipmentId: "s1" });
    const due = Math.floor((NOW.getTime() + 30 * 60000) / 60000);
    expect(opts).toEqual({ jobId: `await-webhook-s1-${due}`, delay: 30 * 60000 });
    expect(opts.jobId).not.toContain(":");
    // It schedules nothing for reconcile and leaves the shipment's reconcile pointer alone
    expect(Shipment.updateOne).not.toHaveBeenCalled();
  });

  it("defaults to no delay and works without a tenant", async () => {
    mockTenant = null;
    await expect(queue.scheduleAwaitWebhook(SHIP)).resolves.toBe(true);
    expect(mockAdd.mock.calls[0][2].delay).toBe(0);
  });

  it("reports a failed add as false with a fixed warning, never thrown", async () => {
    mockAdd.mockRejectedValue(new Error("redis://secret@host"));
    await expect(queue.scheduleAwaitWebhook({ ...SHIP, tenantId: "t9" }, { delayMs: 1000 })).resolves.toBe(false);
    await expect(queue.scheduleAwaitWebhook(undefined)).resolves.toBe(false);
    expect(console.warn).toHaveBeenCalledWith("[Courier:queue] await-webhook enqueue failed shipment=s1");
    for (const c of console.warn.mock.calls) expect(JSON.stringify(c)).not.toContain("secret");
  });

  it("awaitWebhookJobId collapses two schedules in the same minute", () => {
    const a = queue.awaitWebhookJobId("s1", new Date("2026-06-01T10:30:05Z"));
    const b = queue.awaitWebhookJobId("s1", new Date("2026-06-01T10:30:55Z"));
    expect(a).toBe(b);
  });
});
