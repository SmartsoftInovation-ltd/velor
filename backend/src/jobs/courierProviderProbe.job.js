"use strict";

const cron = require("node-cron");
const TenantSettings = require("../models/platform/tenantSettings.model");
const { acquireCronLock } = require("./cronLock");
const { runAsPlatform, runForTenant } = require("../tenancy/context");
const settings = require("../settings/settings.service");
const { createPauseStore } = require("../service/couriers/courierPauseStore");
const { createSteadfastClient } = require("../service/couriers/providers/steadfast/steadfastClient");
const { getState, accountEventHandler } = require("../service/couriers/courierIntegrationState.service");

// The provider-wide suspension key has no TTL (a guessed expiry would either hide a live outage
// or keep bookings blocked after Steadfast recovers). This job asks Steadfast with a read-only
// ping and balance call, using one store's keys, and clears the key once both answer.
// The lock makes only one API replica probe per 10-minute slot.
const LOCK_KEY = "p:courier:cron:provider-probe";
const LOCK_SECONDS = 540;

// Outcomes: "ineligible" (no call was made, so it costs no budget), "skip" (asked, no answer),
// "cleared" or "still_suspended". Any throw is caught here so one bad store never ends the
// run: the same stores come back in the same order next run, so a throw would recur forever.
async function probeTenant(tenantId, { pauseStore, clientFactory }) {
  let called = false;
  try {
    return await runForTenant(tenantId, async () => {
      const { authStatus } = await getState("steadfast");
      if (authStatus === "failed" || authStatus === "restricted") return "ineligible";
      const { steadfast } = await settings.getSettings(tenantId);
      if (!steadfast || !steadfast.baseUrl || !steadfast.apiKey || !steadfast.secretKey) return "ineligible";
      const client = clientFactory({
        baseUrl: steadfast.baseUrl,
        apiKey: steadfast.apiKey,
        secretKey: steadfast.secretKey,
        pauseStore,
        // A 401/403 here marks the store's keys failed, so the next run does not pick it again
        onAccountEvent: accountEventHandler("steadfast"),
      });
      called = true;
      if (!(await client.ping()).ok) return "skip";
      if (!(await client.getBalance()).ok) return "skip";
      await pauseStore.clearProviderSuspension("steadfast");
      return "cleared";
    });
  } catch (err) {
    if (err && err.code === "COURIER_SUSPENDED") return "still_suspended";
    // A courier refusal (401, 429, ...) is an ordinary answer; anything else is worth a line.
    // Fixed text only: the error could echo a key.
    if (!(err && typeof err.code === "string")) console.warn("[Courier:probe] tenant failed");
    return called ? "skip" : "ineligible";
  }
}

async function probeProviderSuspension({
  now = new Date(), // eslint-disable-line no-unused-vars
  pauseStore = createPauseStore(),
  clientFactory = createSteadfastClient,
  redis = require("../config/redis.config").cache,
  maxTenants = 3,
} = {}) {
  let result = "idle";
  try {
    if (await pauseStore.getProviderSuspension("steadfast")) {
      if (!(await acquireCronLock(LOCK_KEY, LOCK_SECONDS, { redis }))) {
        result = "locked";
      } else {
        result = "no_tenant";
        const tenants = await runAsPlatform(() =>
          TenantSettings.find({ "data.steadfast.enabled": true }).select("tenantId").lean(),
        );
        // Walk every enabled store, but stop after maxTenants real calls: stores that cannot be
        // asked (failed keys, no keys) are skipped for free, so they can never starve the rest.
        let probes = 0;
        for (const { tenantId } of tenants) {
          if (probes >= maxTenants) break;
          const outcome = await probeTenant(tenantId, { pauseStore, clientFactory });
          if (outcome === "ineligible") continue;
          probes += 1;
          if (outcome === "cleared" || outcome === "still_suspended") {
            result = outcome;
            // The stores' dashboards learn the suspension is over (best effort)
            if (outcome === "cleared") await require("./courierHealth.job").fanOutHealth();
            break;
          }
        }
      }
    }
  } catch {
    // Fixed text only: an error here could echo a key.
    console.warn("[Courier:probe] failed");
  }
  console.log(`[Courier:probe] ${result}`);
  return { result };
}

function scheduleProviderProbe() {
  const expr = process.env.COURIER_PROBE_CRON || "*/10 * * * *";
  if (expr === "off") return;
  cron.schedule(expr, () => probeProviderSuspension(), { timezone: "Asia/Dhaka" });
  console.log(`[Courier:probe] Scheduler registered — cron "${expr}"`);
}

module.exports = { LOCK_KEY, probeProviderSuspension, scheduleProviderProbe };
