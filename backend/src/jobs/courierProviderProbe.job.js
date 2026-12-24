"use strict";

const cron = require("node-cron");
const TenantSettings = require("../models/platform/tenantSettings.model");
const { runAsPlatform, runForTenant } = require("../tenancy/context");
const settings = require("../settings/settings.service");
const { createPauseStore } = require("../service/couriers/courierPauseStore");
const { createSteadfastClient } = require("../service/couriers/providers/steadfast/steadfastClient");
const { getState } = require("../service/couriers/courierIntegrationState.service");

// The provider-wide suspension key has no TTL (a guessed expiry would either hide a live outage
// or keep bookings blocked after Steadfast recovers). This job asks Steadfast with a read-only
// ping and balance call, using one store's keys, and clears the key once both answer.
// The lock makes only one API replica probe per 10-minute slot.
const LOCK_KEY = "p:courier:cron:provider-probe";
const LOCK_SECONDS = 540;
const TENANT_SCAN_LIMIT = 20;

async function probeTenant(tenantId, { pauseStore, clientFactory }) {
  return runForTenant(tenantId, async () => {
    const { authStatus } = await getState("steadfast");
    if (authStatus === "failed" || authStatus === "restricted") return "skip";
    const { steadfast } = await settings.getSettings(tenantId);
    if (!steadfast || !steadfast.baseUrl || !steadfast.apiKey || !steadfast.secretKey) return "skip";
    try {
      const client = clientFactory({
        baseUrl: steadfast.baseUrl,
        apiKey: steadfast.apiKey,
        secretKey: steadfast.secretKey,
        pauseStore,
      });
      if (!(await client.ping()).ok) return "skip";
      if (!(await client.getBalance()).ok) return "skip";
      await pauseStore.clearProviderSuspension("steadfast");
      return "cleared";
    } catch (err) {
      return err && err.code === "COURIER_SUSPENDED" ? "still_suspended" : "skip";
    }
  });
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
      const locked = await redis.set(LOCK_KEY, "1", "EX", LOCK_SECONDS, "NX");
      if (locked !== "OK") {
        result = "locked";
      } else {
        result = "no_tenant";
        const tenants = await runAsPlatform(() =>
          TenantSettings.find({ "data.steadfast.enabled": true }).select("tenantId").limit(TENANT_SCAN_LIMIT).lean(),
        );
        for (const { tenantId } of tenants.slice(0, maxTenants)) {
          const outcome = await probeTenant(tenantId, { pauseStore, clientFactory });
          if (outcome === "cleared" || outcome === "still_suspended") {
            result = outcome;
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
