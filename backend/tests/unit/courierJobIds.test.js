// BullMQ rejects ":" in a custom job id. Every id a courier job is queued under must be built without
// one (ADR-003; Sprint 6 scan 3, replaced by this test). A new id helper belongs in the list below.
jest.mock("bullmq", () => ({ Queue: jest.fn(() => ({ add: jest.fn(), addBulk: jest.fn(), getJob: jest.fn() })) }));
jest.mock("../../src/config/redis.config", () => ({ connection: {} }));

const queue = require("../../src/queues/courier.queue");
const { alertJobId } = require("../../src/service/couriers/courierAlertMail");

const AT = new Date("2026-06-01T10:20:30.000Z");
const ID = "665f1c2e8a1b2c3d4e5f6a7b";

describe("courier job ids", () => {
  const ids = {
    reconcileJobId: queue.reconcileJobId(ID, AT),
    awaitWebhookJobId: queue.awaitWebhookJobId(ID, AT),
    bulkChunkJobId: queue.bulkChunkJobId(ID, 1, 3),
    syncJobId: queue.syncJobId(ID, AT),
    trackingJobId: queue.trackingJobId(ID, AT),
    webhookJobId: queue.webhookJobId(ID),
    tenantSyncJobId: queue.tenantSyncJobId("returns-sync", ID, queue.dhakaDaySlot(AT)),
    payoutsJobId: queue.payoutsJobId(ID, queue.dhakaDaySlot(AT)),
    alertJobId: alertJobId(ID, "AUTH_FAILED", AT),
  };

  it.each(Object.entries(ids))("%s has no colon", (name, id) => {
    expect(typeof id).toBe("string");
    expect(id.length).toBeGreaterThan(0);
    expect(id).not.toContain(":");
  });

  it("covers every exported job id helper", () => {
    const exported = Object.keys(queue).filter((k) => /JobId$/.test(k));
    for (const k of exported) expect(Object.keys(ids)).toContain(k);
  });
});
