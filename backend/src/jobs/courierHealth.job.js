"use strict";

const cron = require("node-cron");
const TenantSettings = require("../models/platform/tenantSettings.model");
const Shipment = require("../models/shipment.model");
const ShipmentEvent = require("../models/shipmentEvent.model");
const CourierWebhookEvent = require("../models/courierWebhookEvent.model");
const { runAsPlatform, runForTenant } = require("../tenancy/context");
const settings = require("../settings/settings.service");
const { getState, setAlert, clearAlert, publishHealth } = require("../service/couriers/courierIntegrationState.service");
const { reenqueueUnprocessed } = require("../service/couriers/courierWebhook.service");
const { mailAlert } = require("../service/couriers/courierAlertMail");
const { acquireCronLock } = require("./cronLock");
const { pollEligibleTenants } = require("./courierPollScheduler.job");

// Every 15 minutes one replica (the lock) checks each v2 store and raises or clears its health
// alerts (FR-OP-5), then re-queues webhook events that were stored but never started.
const LOCK_KEY = "p:courier:cron:health";
const LOCK_SECONDS = 600;
const PROVIDER = "steadfast";
const PATHAO = "pathao";
const HOUR = 3600000;
// One or two failed signatures are a typo or a stray request; three in a day is a wrong token
const UNSIGNED_THRESHOLD = 3;
const OPEN_STATUSES = ["booked", "in_transit", "on_hold", "awaiting_approval"];
const UNKNOWN_BOOKING_AFTER_MS = 24 * HOUR;

async function checkTenant(tenantId, now) {
  const tally = { raised: 0, cleared: 0, reenqueued: 0 };
  const apply = async (code, on) => {
    if (on ? await setAlert(PROVIDER, code, { now }) : await clearAlert(PROVIDER, code)) {
      tally[on ? "raised" : "cleared"] += 1;
      // Only a new raise tells the owner; mailAlert never throws
      if (on) await mailAlert(code, { tenantId, now });
    }
  };
  const state = await getState(PROVIDER);
  const since = new Date(now.getTime() - 24 * HOUR);

  const open = await Shipment.exists({ provider: PROVIDER, active: true, status: { $in: OPEN_STATUSES } });
  const quiet = !state.lastSuccessAt || new Date(state.lastSuccessAt).getTime() < now.getTime() - 2 * HOUR;
  await apply("NO_SUCCESS_2H", Boolean(open) && quiet);

  const unsigned = await CourierWebhookEvent.countDocuments({
    provider: PROVIDER,
    receivedAt: { $gte: since },
    signatureOk: false,
    $or: [{ authOk: true }, { result: "unauthorized" }],
  });
  await apply("WEBHOOK_UNSIGNED", unsigned >= UNSIGNED_THRESHOLD);

  const { steadfast } = await settings.getSettings(tenantId);
  const unheard = !state.lastSignedWebhookAt || new Date(state.lastSignedWebhookAt).getTime() < now.getTime() - 24 * HOUR;
  let silent = false;
  if (steadfast?.webhookToken && unheard) {
    silent = Boolean(await ShipmentEvent.exists({ source: "poll", type: "status", occurredAt: { $gte: since } }));
  }
  await apply("WEBHOOK_SILENT", silent);

  tally.reenqueued = await reenqueueUnprocessed({ now });
  return tally;
}

// Pathao (every store with Pathao on): "no success for 2 hours" while Pathao parcels are open, fed
// by every Pathao call (pathaoProvider.client), and unknown_booking older than 24 h. No owner
// mail: the mail texts name Steadfast. Its
// stored-but-unqueued webhook events are re-queued here too (a Pathao-only store is not in the
// Steadfast list above).
// Sprint 5 daily check, run on every pass: a Pathao booking left unknown_booking for over a day
// (D3: Pathao has no lookup by our invoice) raises UNKNOWN_BOOKING_24H until staff resolve it.
async function checkPathaoTenant(now) {
  const tally = { raised: 0, cleared: 0, reenqueued: 0 };
  const apply = async (code, on) => {
    if (on ? await setAlert(PATHAO, code, { now }) : await clearAlert(PATHAO, code)) tally[on ? "raised" : "cleared"] += 1;
  };
  const state = await getState(PATHAO);
  const open = await Shipment.exists({ provider: PATHAO, active: true, status: { $in: OPEN_STATUSES } });
  const quiet = !state.lastSuccessAt || new Date(state.lastSuccessAt).getTime() < now.getTime() - 2 * HOUR;
  await apply("NO_SUCCESS_2H", Boolean(open) && quiet);

  const unknown = await Shipment.exists({
    provider: PATHAO,
    status: "unknown_booking",
    createdAt: { $lt: new Date(now.getTime() - UNKNOWN_BOOKING_AFTER_MS) },
  });
  await apply("UNKNOWN_BOOKING_24H", Boolean(unknown));
  tally.reenqueued = await reenqueueUnprocessed({ now });
  return tally;
}

async function pathaoTenants() {
  const rows = await runAsPlatform(() => TenantSettings.find({ "data.pathao.enabled": true }).select("tenantId").lean());
  return rows.map((r) => r.tenantId);
}

async function runCourierHealth({ now = new Date(), redis } = {}) {
  if (!(await acquireCronLock(LOCK_KEY, LOCK_SECONDS, redis ? { redis } : undefined))) {
    return { result: "locked", tenants: 0, raised: 0, cleared: 0, reenqueued: 0 };
  }
  const out = { result: "done", tenants: 0, raised: 0, cleared: 0, reenqueued: 0 };
  let ids = [];
  try {
    ids = await pollEligibleTenants();
  } catch {
    console.warn("[Courier:health] failed");
  }
  for (const tenantId of ids) {
    try {
      const t = await runForTenant(tenantId, () => checkTenant(tenantId, now));
      out.tenants += 1;
      out.raised += t.raised;
      out.cleared += t.cleared;
      out.reenqueued += t.reenqueued;
    } catch {
      // Fixed text only: the error could echo a connection string.
      console.warn("[Courier:health] tenant failed");
    }
  }
  let pathaoIds = [];
  try {
    pathaoIds = await pathaoTenants();
  } catch {
    console.warn("[Courier:health] Pathao stores failed");
  }
  for (const tenantId of pathaoIds) {
    try {
      const t = await runForTenant(tenantId, () => checkPathaoTenant(now));
      out.raised += t.raised;
      out.cleared += t.cleared;
      out.reenqueued += t.reenqueued;
    } catch {
      console.warn("[Courier:health] Pathao tenant failed");
    }
  }
  return out;
}

/**
 * After the provider-wide suspension ends, pushes the new health to every store that has
 * Steadfast on. Best effort: one failing store never stops the rest.
 */
async function fanOutHealth() {
  let rows = [];
  try {
    rows = await runAsPlatform(() => TenantSettings.find({ "data.steadfast.enabled": true }).select("tenantId").lean());
  } catch {
    console.warn("[Courier:health] fan-out failed");
    return 0;
  }
  let sent = 0;
  for (const { tenantId } of rows) {
    try {
      // force: the suspension ended, so every store hears it even if its own numbers did not move
      await runForTenant(tenantId, () => publishHealth(PROVIDER, { force: true }));
      sent += 1;
    } catch {
      console.warn("[Courier:health] fan-out tenant failed");
    }
  }
  return sent;
}

function scheduleCourierHealth() {
  const expr = process.env.COURIER_HEALTH_CRON || "*/15 * * * *";
  if (expr === "off") return;
  cron.schedule(expr, () => runCourierHealth(), { timezone: "Asia/Dhaka" });
  console.log(`[Courier:health] Scheduler registered — cron "${expr}"`);
}

module.exports = { LOCK_KEY, LOCK_SECONDS, runCourierHealth, fanOutHealth, scheduleCourierHealth };
