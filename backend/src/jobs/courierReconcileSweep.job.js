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
// A picked row is not picked again for this long
const RETRY_AFTER_MS = 5 * 60000;
// A job in one of these states will still run: queuing another would only pile up duplicates
// while the worker is down, and they would all run at once when it comes back (I2).
const LIVE_STATES = ["waiting", "delayed", "prioritized", "waiting-children", "active"];

// Whether a job for this shipment is still queued: the one nextAt names, and the ones for the
// current and the previous minute (a sweep that added a job but failed to record nextAt, or a
// nextAt that was moved on). A lookup error counts as "not queued": re-queuing is safe (the
// reconcile lease stops a concurrent run), stranding is not.
async function jobStillQueued(shipment, now = new Date()) {
  const dues = [now, new Date(now.getTime() - 60000)];
  if (shipment?.reconcile?.nextAt) dues.unshift(new Date(shipment.reconcile.nextAt));
  const ids = [...new Set(dues.map((due) => reconcileJobId(shipment._id, due)))];
  try {
    for (const id of ids) {
      const job = await courierQueue.getJob(id);
      if (job && LIVE_STATES.includes(await job.getState())) return true;
    }
    return false;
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
          // A shipment parked for its webhook (Pathao, PTH-004) is never swept: only its webhook
          // or staff settle it. A crashed Pathao booking has no window yet, so it is swept once
          // and reconcile parks it without calling Pathao.
          awaitingWebhookUntil: null,
          $and: [
            {
              $or: [
                { "reconcile.nextAt": { $lt: cutoff } },
                { "reconcile.nextAt": null, createdAt: { $lt: cutoff } },
              ],
            },
            // Rotation: a row picked in the last RETRY_AFTER_MS waits its turn (see below)
            { $or: [{ "reconcile.sweptAt": null }, { "reconcile.sweptAt": { $lt: new Date(now.getTime() - RETRY_AFTER_MS) } }] },
          ],
        })
        .project({ _id: 1, tenantId: 1, "reconcile.nextAt": 1 })
        .limit(BATCH)
        .toArray(),
    );
    // Rows that did not get a new job (queued already, enqueue failed, or threw) are stamped
    // after the loop: a row that fails every time (a poison row) would otherwise be first again
    // at every sweep and starve the rest. A separate field, not nextAt: nextAt names the row's
    // queued job, and moving it would hide that job from the live-job check and let the sweep
    // add a duplicate while the worker is down.
    const rotate = [];
    for (const { _id, tenantId, reconcile } of rows) {
      try {
        const ok = await runForTenant(tenantId, async () => {
          const found = await Shipment.findById(_id).lean();
          if (!found) return false;
          // The job (if any) was added under the nextAt the row had when it was picked
          const shipment = { ...found, reconcile: { ...found.reconcile, nextAt: reconcile?.nextAt ?? null } };
          if (await isQueued(shipment, now)) return false;
          // scheduleReconcile reports a failed enqueue as false instead of throwing
          return (await schedule(shipment, { delayMs: 0, now: () => now })) !== false;
        });
        if (ok) queued += 1;
        else rotate.push(_id);
      } catch {
        rotate.push(_id);
        // Fixed text and the id only: the error could echo a connection string.
        console.warn(`[Courier:sweep] shipment ${_id} failed`);
      }
    }
    if (rotate.length) {
      try {
        await runAsPlatform(() => Shipment.collection.updateMany({ _id: { $in: rotate } }, { $set: { "reconcile.sweptAt": now } }));
      } catch {
        console.warn("[Courier:sweep] rotate failed");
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
