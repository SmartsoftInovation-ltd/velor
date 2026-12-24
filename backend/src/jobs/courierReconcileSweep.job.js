"use strict";

const cron = require("node-cron");
const Shipment = require("../models/shipment.model");
const { runAsPlatform, runForTenant } = require("../tenancy/context");
const { courierQueue, reconcileJobId, scheduleReconcile } = require("../queues/courier.queue");
const { acquireCronLock } = require("./cronLock");

// A reconcile job lives only in Redis. If it is lost (Redis flush, failed enqueue), the
// shipment sits in booking/unknown_booking forever. Every booking records when its next job is
// due (reconcile.nextAt); this sweep re-enqueues the ones whose time passed long ago, and the
// ones that never got a job at all (the Sprint 2 backlog: nextAt null, created long ago).
// The job id has the due minute in it, so re-queuing a job that still exists adds nothing.
// A stalled shipment is left alone: it needs a person, and a sweep would re-check it forever.
const LOCK_KEY = "p:courier:cron:reconcile-sweep";
const LOCK_SECONDS = 240;
const OVERDUE_MS = 2 * 60000;
const BATCH = 200;
// A job in one of these states will still run: queuing another would only pile up duplicates
// while the worker is down, and they would all run at once when it comes back (I2).
const LIVE_STATES = ["waiting", "delayed", "prioritized", "waiting-children", "active"];

// Whether the job recorded by nextAt is still queued. A lookup error counts as "not queued":
// re-queuing is safe (the reconcile lease stops a concurrent run), stranding is not.
async function jobStillQueued(shipment) {
  const nextAt = shipment?.reconcile?.nextAt;
  if (!nextAt) return false;
  try {
    const job = await courierQueue.getJob(reconcileJobId(shipment._id, new Date(nextAt)));
    if (!job) return false;
    return LIVE_STATES.includes(await job.getState());
  } catch {
    return false;
  }
}

async function sweepReconcile({
  now = new Date(),
  redis,
  schedule = scheduleReconcile,
  isQueued = jobStillQueued,
} = {}) {
  if (!(await acquireCronLock(LOCK_KEY, LOCK_SECONDS, redis ? { redis } : undefined))) {
    return { result: "locked", queued: 0 };
  }
  let queued = 0;
  try {
    const cutoff = new Date(now.getTime() - OVERDUE_MS);
    // Raw collection: the sweep spans every store, and runAsPlatform is the sanctioned way to
    // read across them. Only ids come back; each shipment is loaded inside its own tenant.
    const rows = await runAsPlatform(() =>
      Shipment.collection
        .find({
          status: { $in: ["booking", "unknown_booking"] },
          "reconcile.lastResult": { $ne: "stalled" },
          $or: [
            { "reconcile.nextAt": { $lt: cutoff } },
            { "reconcile.nextAt": null, createdAt: { $lt: cutoff } },
          ],
        })
        .project({ _id: 1, tenantId: 1 })
        .limit(BATCH)
        .toArray(),
    );
    for (const { _id, tenantId } of rows) {
      try {
        const ok = await runForTenant(tenantId, async () => {
          const shipment = await Shipment.findById(_id).lean();
          if (!shipment) return false;
          if (await isQueued(shipment)) return false;
          // scheduleReconcile reports a failed enqueue as false instead of throwing
          return (await schedule(shipment, { delayMs: 0, now: () => now })) !== false;
        });
        if (ok) queued += 1;
      } catch {
        // Fixed text and the id only: the error could echo a connection string.
        console.warn(`[Courier:sweep] shipment ${_id} failed`);
      }
    }
  } catch {
    console.warn("[Courier:sweep] failed");
  }
  if (queued > 0) console.log(`[Courier:sweep] queued ${queued}`);
  return { result: "done", queued };
}

function scheduleReconcileSweep() {
  const expr = process.env.COURIER_RECONCILE_SWEEP_CRON || "*/5 * * * *";
  if (expr === "off") return;
  cron.schedule(expr, () => sweepReconcile(), { timezone: "Asia/Dhaka" });
  console.log(`[Courier:sweep] Scheduler registered — cron "${expr}"`);
}

module.exports = { LOCK_KEY, sweepReconcile, scheduleReconcileSweep };
