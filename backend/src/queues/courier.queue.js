const { Queue } = require("bullmq");
const { connection } = require("@/config/redis.config");
const { tenantAwareQueue } = require("@/tenancy/queue");
const { getTenantId, runForTenant } = require("@/tenancy/context");
const Shipment = require("@/models/shipment.model");
const { queuePrefix } = require("./prefix");

const COURIER_QUEUE_NAME = "courier";

// attempts: 1 because a reconcile retries by re-enqueueing with the next delay, never by
// BullMQ attempts: a BullMQ retry would ignore the 1/2/5/10-minute schedule.
const courierQueue = tenantAwareQueue(new Queue(COURIER_QUEUE_NAME, {
  prefix: queuePrefix(),
  connection,
  defaultJobOptions: {
    attempts: 1,
    removeOnComplete: 1000,
    removeOnFail: 5000,
  },
}));

// Minutes to wait after tries 0, 1, 2 and >= 3 already spent (Rulings, backend-design §6)
const RECONCILE_DELAYS_MIN = [1, 2, 5, 10];
// A run that could not ask Steadfast (store paused, not configured, disabled) waits this long
const BLOCKED_DELAY_MIN = 10;

const reconcileDelayMs = (tries) =>
  RECONCILE_DELAYS_MIN[Math.min(Math.max(Number(tries) || 0, 0), RECONCILE_DELAYS_MIN.length - 1)] * 60000;

// BullMQ rejects ":" in custom ids. The due-minute suffix keeps a re-enqueue with the same
// delay (a refunded try) from colliding with the just-completed job, which BullMQ would
// silently drop as a duplicate; two enqueues in the same minute still collapse into one.
const reconcileJobId = (shipmentId, dueAt) =>
  `reconcile-${shipmentId}-${Math.floor(dueAt.getTime() / 60000)}`;

/**
 * Enqueues the next reconcile of a shipment and records when it is due. Best effort:
 * a failure is logged with fixed text and reported as false, never thrown, so it can
 * never change a booking result. The sweeper re-enqueues what this misses.
 */
const scheduleReconcile = async (
  shipment,
  { delayMs = reconcileDelayMs(shipment?.reconcile?.tries ?? 0), now = () => new Date() } = {},
) => {
  const tenantId = shipment?.tenantId || getTenantId();
  const run = async () => {
    const dueAt = new Date(now().getTime() + delayMs);
    await courierQueue.add(
      "reconcile",
      { shipmentId: String(shipment._id) },
      { jobId: reconcileJobId(shipment._id, dueAt), delay: delayMs },
    );
    await Shipment.updateOne({ _id: shipment._id }, { $set: { "reconcile.nextAt": dueAt } });
    return true;
  };
  try {
    return await (tenantId ? runForTenant(tenantId, run) : run());
  } catch (_) {
    console.warn(`[Courier:queue] reconcile enqueue failed shipment=${shipment?._id}`);
    return false;
  }
};

module.exports = {
  courierQueue,
  COURIER_QUEUE_NAME,
  RECONCILE_DELAYS_MIN,
  BLOCKED_DELAY_MIN,
  reconcileDelayMs,
  reconcileJobId,
  scheduleReconcile,
};
