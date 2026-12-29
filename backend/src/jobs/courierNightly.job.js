"use strict";

const cron = require("node-cron");
const Shipment = require("../models/shipment.model");
const { runForTenant } = require("../tenancy/context");
const { enqueueTenantSync, enqueuePayoutsSync, enqueueTracking, dhakaDaySlot } = require("../queues/courier.queue");
const { getState } = require("../service/couriers/courierIntegrationState.service");
const { acquireCronLock } = require("./cronLock");
const { callsAllowed, pollEligibleTenants, PROVIDERS } = require("./courierPollScheduler.job");

// Once a night one replica (the lock) queues, per store with Steadfast on and the courier v2 flag
// set, Steadfast's return, parcel-state and payout syncs and a tracking fetch for parcels on the
// road (Pathao has none of those APIs: its returns and payment invoices arrive by webhook). In
// every store with any courier on, parcels with no final answer after 45 days are marked stale and
// stop being polled, whatever their courier. Only ids go into the queue.
const LOCK_KEY = "p:courier:cron:nightly";
const LOCK_SECONDS = 3000;
const PROVIDER = "steadfast";
const STALE_AFTER_MS = 45 * 86400000;
const TRACKING_LIMIT = 500;
const NIGHTLY_SYNCS = ["returns-sync", "parcel-states-sync"];

// Age is bookedAt, else createdAt (the same rule as nextPollAt; a migrated parcel has an old
// bookedAt and a new createdAt)
const markStale = async (now) => {
  const cut = new Date(now.getTime() - STALE_AFTER_MS);
  const res = await Shipment.updateMany(
    {
      active: true,
      status: { $nin: Shipment.FINAL_STATUSES },
      $or: [{ bookedAt: { $lt: cut } }, { bookedAt: null, createdAt: { $lt: cut } }],
      "sync.stale": { $ne: true },
    },
    { $set: { "sync.stale": true, "sync.nextPollAt": null } },
  );
  return res.modifiedCount ?? 0;
};

async function runCourierNightly({
  now = new Date(),
  redis,
  enqueue = { tenantSync: enqueueTenantSync, payouts: enqueuePayoutsSync, tracking: enqueueTracking },
} = {}) {
  if (!(await acquireCronLock(LOCK_KEY, LOCK_SECONDS, redis ? { redis } : undefined))) {
    return { result: "locked", tenants: 0, stale: 0 };
  }
  let tenants = 0;
  let stale = 0;
  // Steadfast's stores get the syncs; a store with only another courier on still gets markStale
  const steadfastIds = new Set();
  const ids = new Set();
  for (const provider of PROVIDERS) {
    try {
      for (const id of await pollEligibleTenants(provider)) {
        ids.add(String(id));
        if (provider === PROVIDER) steadfastIds.add(String(id));
      }
    } catch {
      console.warn("[Courier:nightly] failed");
    }
  }
  const slot = dhakaDaySlot(now);
  for (const tenantId of ids) {
    try {
      const marked = await runForTenant(tenantId, async () => {
        const stored = await markStale(now);
        if (!steadfastIds.has(tenantId)) return { stored, called: false };
        // A failed or restricted store, or one in a pause, is never called
        if (!callsAllowed(await getState(PROVIDER), now)) return { stored, called: false };
        // Its own catch, so the parcels marked stale above are still counted
        try {
          for (const name of NIGHTLY_SYNCS) await enqueue.tenantSync(name, { slot, tenantId });
          await enqueue.payouts({ slot, tenantId });
          // The least recently fetched first (never fetched sorts first), so the cap rotates
          // through every parcel instead of taking the same ones each night
          // Steadfast's tracking only: another courier's parcels are not read here (Task 14)
          const moving = await Shipment.find({ provider: PROVIDER, active: true, status: { $in: ["in_transit", "on_hold"] } })
            .sort({ "sync.trackingFetchedAt": 1, _id: 1 })
            .limit(TRACKING_LIMIT)
            .select("_id tenantId")
            .lean();
          for (const shipment of moving) await enqueue.tracking(shipment, { now: () => now });
        } catch {
          // Fixed text only: the error could echo a connection string.
          console.warn("[Courier:nightly] enqueue failed");
          return { stored, called: false };
        }
        return { stored, called: true };
      });
      stale += marked.stored;
      if (marked.called) tenants += 1;
    } catch {
      // Fixed text only: the error could echo a connection string.
      console.warn("[Courier:nightly] tenant failed");
    }
  }
  console.log(`[Courier:nightly] tenants ${tenants}, stale ${stale}`);
  return { result: "done", tenants, stale };
}

function scheduleCourierNightly() {
  const expr = process.env.COURIER_NIGHTLY_CRON || "30 2 * * *";
  if (expr === "off") return;
  cron.schedule(expr, () => runCourierNightly(), { timezone: "Asia/Dhaka" });
  console.log(`[Courier:nightly] Scheduler registered — cron "${expr}"`);
}

module.exports = { LOCK_KEY, LOCK_SECONDS, runCourierNightly, scheduleCourierNightly };
