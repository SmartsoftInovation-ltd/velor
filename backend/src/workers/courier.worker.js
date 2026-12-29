"use strict";

require("dotenv").config();
require("module-alias/register");
require("../config/timezone");

const { Worker } = require("bullmq");
const { tenantJob } = require("@/tenancy/queue");
const {
  startSettingsInvalidationListener,
} = require("@/settings/settings.service");
const {
  COURIER_QUEUE_NAME,
  BLOCKED_DELAY_MIN,
  reconcileDelayMs,
  scheduleReconcile,
} = require("@/queues/courier.queue");
const { connection } = require("@/config/redis.config");
const { queuePrefix } = require("@/queues/prefix");
const { dbConnect } = require("@/database/db");
const { onShutdown } = require("@/lib/gracefulShutdown");
const { customError } = require("@/lib/CustomError");
const Shipment = require("@/models/shipment.model");
const shipmentService = require("@/service/couriers/shipment.service");
const shipmentSync = require("@/service/couriers/shipmentSync.service");
const bulkBooking = require("@/service/couriers/bulkBooking.service");
const courierWebhook = require("@/service/couriers/courierWebhook.service");
const courierReturn = require("@/service/couriers/courierReturn.service");
const courierPayout = require("@/service/couriers/courierPayout.service");

// Boot sequence of the process. The dependencies are injectable so a test can run it
// without a database, a worker or signal handlers.
function bootCourierWorker(overrides) {
  const deps = {
    connectDb: dbConnect,
    startListener: startSettingsInvalidationListener,
    startWorker: () => startCourierWorker(),
    registerShutdown: onShutdown,
    exit: (code) => process.exit(code),
    ...overrides,
  };
  return deps
    .connectDb()
    .then(() => {
      // Fixed text only: a Mongo or Redis message can carry a host name or credentials
      deps.startListener().catch(() =>
        console.error("[Courier:worker] settings invalidation listener failed"),
      );
      console.log("✅ Courier Worker DB connected");
      const worker = deps.startWorker();
      // close() waits for the jobs already running before the process exits
      deps.registerShutdown("courier-worker", () => worker.close());
    })
    .catch(() => {
      console.error("❌ Courier Worker DB connection failed");
      deps.exit(1);
    });
}

// Only when run as a process (npm run worker:courier); tests require the module
// for its processor without connecting or starting a worker.
if (require.main === module) bootCourierWorker();

// Results after which nothing is left to check: the job chain stops here
// "awaiting": a courier without an invoice lookup parked the shipment for its webhook (PTH-004)
const TERMINAL = ["adopted", "retried_booked", "failed", "skipped", "stalled", "awaiting"];
const SETTLEABLE = ["booking", "unknown_booking"];

/**
 * One reconcile run. The worker is the only place that enqueues follow-ups (Rulings):
 * reconcile() itself never touches the queue.
 */
const processReconcileJob = async (
  job,
  { reconcile = shipmentService.reconcile, schedule = scheduleReconcile, now = () => new Date() } = {},
) => {
  const { shipmentId } = job.data;
  let result;
  let shipment;
  let blocked;
  let leased;
  try {
    ({ result, shipment, blocked, leased } = await reconcile(shipmentId, { now }));
  } catch (err) {
    // A coded courier error before any lookup (store paused, not configured, disabled):
    // nothing was asked, so wait the blocked delay and ask again. Anything else is a bug
    // and fails the job; the sweeper picks the shipment up again.
    if (err instanceof customError && typeof err.code === "string") {
      const s = await Shipment.findById(shipmentId).lean();
      if (s && SETTLEABLE.includes(s.status)) {
        await schedule(s, { delayMs: BLOCKED_DELAY_MIN * 60000, now });
      }
      return { result: "deferred", code: err.code };
    }
    throw err;
  }

  // Another run holds the shipment's lease: it owns the outcome and schedules the follow-up,
  // so this one must not clear the nextAt that run is about to set.
  if (result === "skipped" && leased) return { result, leased: true };

  if (TERMINAL.includes(result)) {
    await Shipment.updateOne({ _id: shipmentId }, { $set: { "reconcile.nextAt": null } });
    // A bulk shipment settled later moves its batch item out of "checking" (Rulings)
    if (shipment?.batch) await bulkBooking.recordReconciled(shipment);
    return { result };
  }

  // "undetermined" | "retried_unknown". A blocked re-send (not found, booking writes off)
  // refunded its try and could not act, so it waits the blocked delay like a paused store.
  const delayMs = blocked ? BLOCKED_DELAY_MIN * 60000 : reconcileDelayMs(shipment.reconcile.tries);
  await schedule(shipment, { delayMs, now });
  return { result };
};

// The end of an uncertain booking's webhook wait (Task 9): a shipment still unknown is handed to
// staff. It never calls the courier and never re-sends (PTH-004). Only the result is returned.
const processAwaitWebhookJob = async (job, { expire = shipmentService.expireAwaitWebhook, now = () => new Date() } = {}) => {
  const { result, shipment } = await expire(job.data.shipmentId, { now });
  // An open shipment keeps its batch item "checking" (recordReconciled leaves it); one settled
  // meanwhile moves its item out
  if (shipment?.batch) await bulkBooking.recordReconciled(shipment);
  return { result };
};

// One chunk of a bulk booking. Job data is ids only: the batch holds the orders. A throw is
// retried by BullMQ (a re-run books only pending items). On the last attempt the chunk's pending
// items fail with a fixed message, so the batch can finish and Retry failed works.
const processBulkChunkJob = async (
  job,
  { process = bulkBooking.processBulkChunk, failPending = bulkBooking.failChunkPending } = {},
) => {
  const { batchId, chunk, round } = job.data;
  try {
    return await process(batchId, { chunk, round });
  } catch (err) {
    if ((job.attemptsMade ?? 0) + 1 >= (job.opts?.attempts ?? 1)) await failPending(batchId, { chunk, round });
    throw err;
  }
};

const SYNC_FAILED_RETRY_MS = 15 * 60000;

// One poll or webhook-triggered read. The job never retries (attempts 1): a coded or failed read
// is already scheduled by syncShipment. A throw it did not handle (a settings read, Mongo) is
// logged with fixed text and pushes nextPollAt like a failed read, so the scheduler does not
// re-queue the shipment on every run. Only the result goes into the job's return value.
const processSyncJob = async (job, { sync = shipmentSync.syncShipment, now = () => new Date() } = {}) => {
  const { shipmentId, reason } = job.data;
  try {
    const { result } = await sync(shipmentId, { source: reason === "webhook" ? "webhook" : "poll" });
    return { result };
  } catch {
    console.warn(`[Courier:sync] job failed shipment=${shipmentId}`);
    try {
      await Shipment.updateOne(
        { _id: shipmentId },
        { $inc: { "sync.failures": 1 }, $set: { "sync.nextPollAt": new Date(now().getTime() + SYNC_FAILED_RETRY_MS) } },
      );
    } catch {
      console.warn(`[Courier:sync] reschedule failed shipment=${shipmentId}`);
    }
    return { result: "failed" };
  }
};

// A background tracking fetch (H10). A failure only means the timeline stays as it was.
const processTrackingJob = async (job, { refresh = shipmentSync.refreshTracking } = {}) => {
  const { shipmentId } = job.data;
  try {
    return await refresh(shipmentId);
  } catch {
    console.warn(`[Courier:tracking] job failed shipment=${shipmentId}`);
    return { result: "failed", eventsAdded: 0 };
  }
};

// One stored webhook event. A throw is retried by BullMQ (3 attempts): the service leaves
// processedAt null on an error, so the retry runs the event again. Only the result is returned.
const processWebhookJob = async (job, { process = courierWebhook.processWebhookEvent } = {}) => {
  const { result } = await process(job.data.eventId);
  return { result };
};

// Codes that mean "the store can't call Steadfast right now": the nightly job ends quietly and runs
// again tomorrow. Anything else (Steadfast down, a bug) fails the job so BullMQ retries it.
const SYNC_DEFERRED_CODES = [
  "COURIER_NOT_CONFIGURED", "COURIER_DISABLED", "COURIER_AUTH_FAILED", "COURIER_ACCOUNT_RESTRICTED", "COURIER_RATE_LIMITED",
  "COURIER_SUSPENDED",
];

// The nightly per-tenant syncs: job data is {} plus the tenant. Only counts are returned.
const processTenantSyncJob = async (job, { run }) => {
  try {
    return { result: "done", ...(await run()) };
  } catch (err) {
    if (err instanceof customError && SYNC_DEFERRED_CODES.includes(err.code)) return { result: "deferred", code: err.code };
    console.warn(`[Courier:${job.name}] job failed`);
    throw err;
  }
};

const processReturnsSyncJob = (job, { run = courierReturn.syncReturnRequests } = {}) => processTenantSyncJob(job, { run });
const processParcelStatesSyncJob = (job, { run = courierReturn.syncParcelStates } = {}) => processTenantSyncJob(job, { run });

const processPayoutsSyncJob = (job, { run = courierPayout.syncPayouts } = {}) => processTenantSyncJob(job, { run });

const processCourierJob = (job) => {
  if (job.name === "payouts-sync") return processPayoutsSyncJob(job);
  if (job.name === "returns-sync") return processReturnsSyncJob(job);
  if (job.name === "parcel-states-sync") return processParcelStatesSyncJob(job);
  if (job.name === "webhook") return processWebhookJob(job);
  if (job.name === "sync") return processSyncJob(job);
  if (job.name === "tracking") return processTrackingJob(job);
  if (job.name === "reconcile") return processReconcileJob(job);
  if (job.name === "await-webhook") return processAwaitWebhookJob(job);
  if (job.name === "bulk-chunk") return processBulkChunkJob(job);
  return Promise.reject(new Error(`Unknown courier job ${job.name}`));
};

function startCourierWorker(options = {}) {
  const worker = new Worker(COURIER_QUEUE_NAME, tenantJob(processCourierJob), {
    connection,
    prefix: queuePrefix(),
    concurrency: Number(process.env.COURIER_WORKER_CONCURRENCY) || 5,
    ...options,
  });

  // Job id and result only: job data and errors may carry nothing else worth logging
  worker.on("ready", () => console.log("✅ Courier Worker ready"));
  worker.on("completed", (job, result) =>
    console.log(`✅ Courier Job completed [${job.id}] result=${result?.result}`),
  );
  worker.on("failed", (job) => console.error(`❌ Courier Job failed [${job?.id}]`));
  worker.on("error", () => console.error("🔥 Courier Worker error"));

  return worker;
}

module.exports = {
  bootCourierWorker, startCourierWorker, processCourierJob, processReconcileJob, processAwaitWebhookJob, processBulkChunkJob, processSyncJob, processTrackingJob, processWebhookJob,
  processReturnsSyncJob, processParcelStatesSyncJob, processPayoutsSyncJob,
};
