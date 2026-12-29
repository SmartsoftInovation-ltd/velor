"use strict";

const cron = require("node-cron");
const TenantSettings = require("../models/platform/tenantSettings.model");
const Shipment = require("../models/shipment.model");
const { runAsPlatform, runForTenant } = require("../tenancy/context");
const { enqueueSync } = require("../queues/courier.queue");
const { getState } = require("../service/couriers/courierIntegrationState.service");
const { acquireCronLock } = require("./cronLock");

// Every 5 minutes one replica (the lock) queues a sync for each shipment whose nextPollAt has
// passed, per courier and per store with that courier on and the courier v2 flag set. Only ids go
// into the queue; the worker reads the courier. enqueueSync pushes nextPollAt 15 minutes out, so
// a down worker is not fed the same shipment on every run. Steadfast's poll is its status source;
// Pathao's is the safety net behind its webhook (its nextPollAt comes from the provider's
// nextPollDelay, and syncShipment skips a shipment its webhook spoke about recently).
const LOCK_KEY = "p:courier:cron:poll";
const LOCK_SECONDS = 240;
const PROVIDERS = ["steadfast", "pathao"];
const PROVIDER = "steadfast";

// Whether a store may be asked now: keys not failed, account not restricted, no pause running.
// Shared with the nightly job (Task 10).
const callsAllowed = (state, now = new Date()) => {
  if (!state) return true;
  if (state.authStatus === "failed" || state.authStatus === "restricted") return false;
  return !(state.pausedUntil && new Date(state.pausedUntil).getTime() > now.getTime());
};

// Stores that have the courier on and the v2 flag set (the flag lives in the steadfast section
// for every courier, D3). Read across stores, so as platform.
const pollEligibleTenants = async (provider = PROVIDER) => {
  const rows = await runAsPlatform(() =>
    TenantSettings.find({ [`data.${provider}.enabled`]: true, "data.steadfast.courierV2": true })
      .select("tenantId")
      .lean(),
  );
  return rows.map((r) => r.tenantId);
};

// Up to this share of a run's batch goes to cancelled parcels, so a store with many due active
// parcels cannot starve their returns
const CANCELLED_SHARE = 0.25;

// The shipments of the current store that are due, earliest first in each group. A cancelled
// parcel is not active, but its return is still polled, so it has its own lookup (and its own
// partial index); both stay tenant-scoped through the plugin. Cancelled ones come first: they
// are the ones that starved behind the active ones.
// The two lookups as plain filter / sort / limit, so the load test explains exactly these
const DUE_SORT = { "sync.nextPollAt": 1 };
// One courier per lookup, so each courier's own budget and account state apply
const cancelledDueQuery = (now, limit, provider = PROVIDER) => ({
  filter: { provider, status: "cancelled", "sync.nextPollAt": { $lte: now } },
  sort: DUE_SORT,
  limit: Math.ceil(limit * CANCELLED_SHARE),
});
const activeDueQuery = (now, room, provider = PROVIDER) => ({
  filter: { provider, active: true, "sync.nextPollAt": { $lte: now } }, sort: DUE_SORT, limit: room,
});

const dueShipments = async (now, limit, provider = PROVIDER) => {
  const c = cancelledDueQuery(now, limit, provider);
  const cancelled = await Shipment.find(c.filter).sort(c.sort).limit(c.limit).select("_id").lean();
  // limit(0) means no limit in Mongo, so a batch the cancelled ones filled skips the lookup
  const room = Math.max(0, limit - cancelled.length);
  if (room === 0) return cancelled;
  const a = activeDueQuery(now, room, provider);
  const active = await Shipment.find(a.filter).sort(a.sort).limit(a.limit).select("_id").lean();
  return [...cancelled, ...active];
};

async function runPollScheduler({
  now = new Date(),
  redis,
  enqueue = enqueueSync,
  limit = Number(process.env.COURIER_POLL_BATCH) || 200,
} = {}) {
  if (!(await acquireCronLock(LOCK_KEY, LOCK_SECONDS, redis ? { redis } : undefined))) {
    return { result: "locked", queued: 0, tenants: 0 };
  }
  let queued = 0;
  const seen = new Set();
  for (const provider of PROVIDERS) {
    let ids = [];
    try {
      ids = await pollEligibleTenants(provider);
    } catch {
      console.warn("[Courier:poll] failed");
    }
    for (const tenantId of ids) {
      try {
        const count = await runForTenant(tenantId, async () => {
          if (!callsAllowed(await getState(provider), now)) return null;
          let n = 0;
          for (const shipment of await dueShipments(now, limit, provider)) {
            // enqueueSync reports a failed enqueue as false instead of throwing
            if ((await enqueue(shipment, { delayMs: 0, now: () => now })) !== false) n += 1;
          }
          return n;
        });
        if (count === null) continue;
        seen.add(String(tenantId));
        queued += count;
      } catch {
        // Fixed text only: the error could echo a connection string.
        console.warn("[Courier:poll] tenant failed");
      }
    }
  }
  const tenants = seen.size;
  if (queued > 0) console.log(`[Courier:poll] queued ${queued}`);
  return { result: "done", queued, tenants };
}

function schedulePollScheduler() {
  const expr = process.env.COURIER_POLL_CRON || "*/5 * * * *";
  if (expr === "off") return;
  cron.schedule(expr, () => runPollScheduler(), { timezone: "Asia/Dhaka" });
  console.log(`[Courier:poll] Scheduler registered — cron "${expr}"`);
}

module.exports = {
  cancelledDueQuery, activeDueQuery, LOCK_KEY, LOCK_SECONDS, PROVIDERS, callsAllowed, pollEligibleTenants, runPollScheduler, schedulePollScheduler,
};
