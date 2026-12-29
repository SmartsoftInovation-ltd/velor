"use strict";

const cron = require("node-cron");
const { isCourierEnabled } = require("../config/courier.config");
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

// Only an answer that points at the store's account (bad keys, restricted, locked out) spends the
// probe budget: that store will not be asked again. A timeout or a 5xx says nothing about the
// store and costs nothing, so the next store gets its turn; MAX_ATTEMPTS still bounds the run.
const BUDGET_CODES = new Set([
  "COURIER_AUTH_FAILED",
  "COURIER_RESTRICTED",
  "COURIER_ACCOUNT_RESTRICTED",
  "COURIER_LOCKED_OUT",
  "COURIER_RATE_LIMITED",
]);
const MAX_ATTEMPTS = 10;

// Outcomes: "ineligible" (no call was made, so it costs no budget), "unanswered" (asked, a
// non-account failure: no budget), "skip" (asked, an account failure: costs budget),
// "cleared" or "still_suspended". Any throw is caught here so one bad store never ends the
// run: the same stores come back in the same order next run, so a throw would recur forever.
const failureOutcome = (envelope) => (BUDGET_CODES.has(envelope?.error?.code) ? "skip" : "unanswered");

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
      const ping = await client.ping();
      if (!ping.ok) return failureOutcome(ping);
      const balance = await client.getBalance();
      if (!balance.ok) return failureOutcome(balance);
      await pauseStore.clearProviderSuspension("steadfast");
      return "cleared";
    });
  } catch (err) {
    if (err && err.code === "COURIER_SUSPENDED") return "still_suspended";
    // A courier refusal (401, 429, ...) is an ordinary answer; anything else is worth a line.
    // Fixed text only: the error could echo a key.
    if (!(err && typeof err.code === "string")) console.warn("[Courier:probe] tenant failed");
    if (!called) return "ineligible";
    return BUDGET_CODES.has(err && err.code) ? "skip" : "unanswered";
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
        let attempts = 0;
        for (const { tenantId } of tenants) {
          if (probes >= maxTenants || attempts >= MAX_ATTEMPTS) break;
          const outcome = await probeTenant(tenantId, { pauseStore, clientFactory });
          if (outcome === "ineligible") continue;
          attempts += 1;
          if (outcome === "unanswered") continue;
          probes += 1;
          if (outcome === "cleared" || outcome === "still_suspended") {
            result = outcome;
            // The stores' dashboards learn the suspension is over (best effort)
            // Required here, not at the top: keeps this file free of the health job's imports at load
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
  // COURIER_ENABLED kill switch: no courier cron while courier is off
  if (!isCourierEnabled()) return;
  cron.schedule(expr, () => probeProviderSuspension(), { timezone: "Asia/Dhaka" });
  console.log(`[Courier:probe] Scheduler registered — cron "${expr}"`);
}

module.exports = { LOCK_KEY, probeProviderSuspension, scheduleProviderProbe };
