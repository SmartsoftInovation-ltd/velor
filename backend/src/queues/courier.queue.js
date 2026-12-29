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

// One await-webhook job per shipment and due minute. No ":" (BullMQ rejects it).
const awaitWebhookJobId = (shipmentId, dueAt) =>
  `await-webhook-${shipmentId}-${Math.floor(dueAt.getTime() / 60000)}`;

/**
 * Queues the end of an uncertain booking's webhook wait (a courier that cannot look an invoice
 * up, PTH-004): when it runs, a shipment still unknown is handed to staff. It never calls the
 * courier. Best effort: a failure is logged with fixed text and reported as false, never thrown.
 */
const scheduleAwaitWebhook = async (shipment, { delayMs = 0, now = () => new Date() } = {}) => {
  const tenantId = shipment?.tenantId || getTenantId();
  const run = async () => {
    const dueAt = new Date(now().getTime() + delayMs);
    await courierQueue.add(
      "await-webhook",
      { shipmentId: String(shipment._id) },
      { jobId: awaitWebhookJobId(shipment._id, dueAt), delay: delayMs },
    );
    return true;
  };
  try {
    return await (tenantId ? runForTenant(tenantId, run) : run());
  } catch (_) {
    console.warn(`[Courier:queue] await-webhook enqueue failed shipment=${shipment?._id}`);
    return false;
  }
};

// A bulk-chunk job may retry (a Mongo step-down, a deploy race): a re-run touches only items still
// pending, and "sending" items belong to reconcile. Set on this enqueue only: reconcile stays at 1.
const BULK_CHUNK_ATTEMPTS = 3;
const BULK_CHUNK_BACKOFF = { type: "exponential", delay: 1000 };

// One job per chunk and round. BullMQ rejects ":" in custom ids (Sprint 3 Ruling); the id also
// keeps a second enqueue of the same chunk from adding a second job.
const bulkChunkJobId = (batchId, round, chunk) => `bulk-${batchId}-${round}-${chunk}`;

/**
 * Adds one chunk's job in the current tenant (H4, H6 and the batch sweeper share it, F15).
 * Throws on a failed add.
 */
const enqueueBulkChunk = (batchId, round, chunk) =>
  courierQueue.add("bulk-chunk", { batchId: String(batchId), chunk, round }, {
    jobId: bulkChunkJobId(batchId, round, chunk),
    attempts: BULK_CHUNK_ATTEMPTS,
    backoff: BULK_CHUNK_BACKOFF,
  });

/**
 * Enqueues one bulk-chunk job per distinct chunk of the given round, in the batch's tenant.
 * Job data is ids only. Unlike scheduleReconcile this THROWS: H4 and H6 must answer 502 when
 * the batch could not be queued (Rulings). firstOnly: only the round's first chunk; a courier that
 * books one order at a time chains the next chunk when one ends (review H1).
 */
const enqueueBulkChunks = async (batch, round, { firstOnly = false } = {}) => {
  const all = [...new Set(batch.items.filter((i) => (i.round ?? 0) === round).map((i) => i.chunk))]
    .sort((a, b) => a - b);
  const chunks = firstOnly ? all.slice(0, 1) : all;
  const run = async () => {
    for (const chunk of chunks) await enqueueBulkChunk(batch._id, round, chunk);
  };
  const tenantId = batch.tenantId || getTenantId();
  // A job without a tenant would fail in the worker (strict) or run unscoped: refuse it here
  if (!tenantId) throw new Error("Bulk chunks need a tenant");
  await runForTenant(tenantId, run);
};

// A sync job that was added claims the shipment for this long: the scheduler skips it until then,
// so a worker that is down does not collect a new job per run (F11). The sync job itself
// overwrites nextPollAt from the interval table.
const SYNC_CLAIM_MS = 15 * 60000;

// One sync per shipment and due minute: a webhook and a scheduled poll in the same minute make
// one job. No ":" (BullMQ rejects it).
const syncJobId = (shipmentId, dueAt) => `sync-${shipmentId}-${Math.floor(dueAt.getTime() / 60000)}`;

/**
 * Queues one sync of a shipment (the poll and webhooks share it). Best effort: a failure is
 * logged with fixed text and reported as false, never thrown. On success nextPollAt moves
 * 15 minutes out as a claim.
 */
const enqueueSync = async (shipment, { delayMs = 0, now = () => new Date(), reason = "poll" } = {}) => {
  const tenantId = shipment?.tenantId || getTenantId();
  const run = async () => {
    const at = now();
    const dueAt = new Date(at.getTime() + delayMs);
    await courierQueue.add(
      "sync",
      { shipmentId: String(shipment._id), reason },
      { jobId: syncJobId(shipment._id, dueAt), delay: delayMs },
    );
    // Never revives a shipment whose polling has stopped (nextPollAt null on a final status):
    // a late webhook may still read it once, but the scheduler must not pick it up again
    await Shipment.updateOne(
      { _id: shipment._id, $or: [{ "sync.nextPollAt": { $ne: null } }, { status: { $nin: Shipment.FINAL_STATUSES } }] },
      { $set: { "sync.nextPollAt": new Date(at.getTime() + delayMs + SYNC_CLAIM_MS) } },
    );
    return true;
  };
  try {
    return await (tenantId ? runForTenant(tenantId, run) : run());
  } catch (_) {
    console.warn(`[Courier:queue] sync enqueue failed shipment=${shipment?._id}`);
    return false;
  }
};

// One tracking fetch per shipment and 5-minute slot
const trackingJobId = (shipmentId, now) => `tracking-${shipmentId}-${Math.floor(now.getTime() / 300000)}`;

/** Queues a tracking fetch (H10 asks for one without calling Steadfast itself). Best effort. */
const enqueueTracking = async (shipment, { now = () => new Date() } = {}) => {
  const tenantId = shipment?.tenantId || getTenantId();
  const run = async () => {
    await courierQueue.add(
      "tracking",
      { shipmentId: String(shipment._id) },
      { jobId: trackingJobId(shipment._id, now()) },
    );
    return true;
  };
  try {
    return await (tenantId ? runForTenant(tenantId, run) : run());
  } catch (_) {
    console.warn(`[Courier:queue] tracking enqueue failed shipment=${shipment?._id}`);
    return false;
  }
};

// One processing job per stored webhook event. No ":" (BullMQ rejects it).
const webhookJobId = (eventId) => `webhook-${eventId}`;

const WEBHOOK_ATTEMPTS = 3;
const WEBHOOK_BACKOFF = { type: "exponential", delay: 30000 };

/**
 * Queues the processing of one stored webhook event (Task 6 consumes it). The receiver answers
 * Steadfast within its 5 s, so the add is raced against timeoutMs. Never throws: false means the
 * event is stored but not queued, and the unprocessed-event sweeper picks it up. This does not
 * enqueue a shipment sync, so a webhook cannot revive a shipment whose polling has stopped.
 */
const enqueueWebhook = async (event, { timeoutMs = 1500 } = {}) => {
  const tenantId = event?.tenantId || getTenantId();
  let timer;
  try {
    const run = async () => courierQueue.add(
      "webhook",
      { eventId: String(event._id) },
      { jobId: webhookJobId(event._id), attempts: WEBHOOK_ATTEMPTS, backoff: WEBHOOK_BACKOFF },
    );
    const adding = tenantId ? runForTenant(tenantId, run) : run();
    adding.catch(() => {}); // a late rejection after the timeout must not go unhandled
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("timeout")), timeoutMs);
    });
    await Promise.race([adding, timeout]);
    return true;
  } catch (_) {
    console.warn("[Courier:webhook] enqueue failed or timed out");
    return false;
  } finally {
    clearTimeout(timer);
  }
};

const TENANT_SYNC_ATTEMPTS = 3;
const TENANT_SYNC_BACKOFF = { type: "exponential", delay: 30000 };

// The Asia/Dhaka calendar day (yyyy-mm-dd) of a moment: UTC+6, no DST, so +6h is exact
const dhakaDay = (at = new Date()) => new Date(new Date(at).getTime() + 6 * 3600000).toISOString().slice(0, 10);
// yyyymmdd in Asia/Dhaka: the day slot of a nightly per-tenant job
const dhakaDaySlot = (at = new Date()) => dhakaDay(at).replace(/-/g, "");

const tenantSyncJobId = (name, tenantId, slot) => `${name}-${tenantId}-${slot}`;
const payoutsJobId = (tenantId, slot) => tenantSyncJobId("payouts-sync", tenantId, slot);

/**
 * Queues one per-tenant job (payouts-sync, and the later nightly syncs) once per slot. The slot
 * is yyyymmdd in Asia/Dhaka, or "hook-<10-minute number>" for a webhook trigger. Best effort:
 * false on a failure, never thrown. Runs in the current tenant unless one is given.
 */
const enqueueTenantSync = async (name, { slot = dhakaDaySlot(), tenantId = getTenantId() } = {}) => {
  const id = tenantId ? String(tenantId) : null;
  if (!id) return false;
  try {
    await runForTenant(id, () => courierQueue.add(
      name,
      {},
      { jobId: tenantSyncJobId(name, id, slot), attempts: TENANT_SYNC_ATTEMPTS, backoff: TENANT_SYNC_BACKOFF },
    ));
    return true;
  } catch (_) {
    console.warn(`[Courier:queue] ${name} enqueue failed`);
    return false;
  }
};

const enqueuePayoutsSync = (options = {}) => enqueueTenantSync("payouts-sync", options);

module.exports = {
  payoutsJobId,
  tenantSyncJobId,
  dhakaDaySlot,
  dhakaDay,
  enqueueTenantSync,
  enqueuePayoutsSync,
  webhookJobId,
  enqueueWebhook,
  WEBHOOK_ATTEMPTS,
  SYNC_CLAIM_MS,
  syncJobId,
  enqueueSync,
  trackingJobId,
  enqueueTracking,
  courierQueue,
  COURIER_QUEUE_NAME,
  RECONCILE_DELAYS_MIN,
  BLOCKED_DELAY_MIN,
  reconcileDelayMs,
  reconcileJobId,
  scheduleReconcile,
  awaitWebhookJobId,
  scheduleAwaitWebhook,
  BULK_CHUNK_ATTEMPTS,
  bulkChunkJobId,
  enqueueBulkChunk,
  enqueueBulkChunks,
};
