"use strict";

const cron = require("node-cron");
const CourierBatch = require("../models/courierBatch.model");
const { runForTenant } = require("../tenancy/context");
const { courierQueue, bulkChunkJobId, enqueueBulkChunk } = require("../queues/courier.queue");
const bulkBooking = require("../service/couriers/bulkBooking.service");
const pollScheduler = require("./courierPollScheduler.job");
const { acquireCronLock } = require("./cronLock");

// A bulk-chunk job lives only in Redis. If it is lost (a Redis flush) its batch stays "queued"
// or "running" for good; if it ended (failed, or completed with items still pending) and the
// last-attempt failChunkPending did not run, the same. Every 10 minutes one replica (the lock)
// looks at batches idle for 15 minutes: a chunk with pending items and no job is queued again
// (the same job id, so it is added once), a chunk whose job ended is failed with the fixed
// message. Pending items were never claimed, so a re-run cannot book an order twice: lockNew's
// unique active-order index and the batch stamp on the shipment stop it (M8).
const LOCK_KEY = "p:courier:cron:batch-sweep";
const LOCK_SECONDS = 540;
const IDLE_MS = 15 * 60000;
const PER_TENANT = 50;
// A completed job is kept (removeOnComplete), so BullMQ would ignore a re-add with its id (F15)
const ENDED_STATES = ["failed", "completed"];
const LIVE_ITEMS = ["pending", "sending"];

// The distinct {round, chunk} pairs of a batch that still have a pending item
const pendingChunks = (batch) => {
  const seen = new Map();
  for (const i of batch.items) {
    if (i.status !== "pending") continue;
    const round = i.round ?? 0;
    seen.set(`${round}-${i.chunk}`, { round, chunk: i.chunk });
  }
  return [...seen.values()].sort((a, b) => a.round - b.round || a.chunk - b.chunk);
};

const sweepBatch = async (batch, { now, queue, out }) => {
  // A courier that books one order at a time (Pathao) runs one chunk of a round at a time (review
  // H1): once a chunk of the round is live or re-added, its later chunks wait to be chained
  const oneAtATime = bulkBooking.isQueued(batch.provider);
  const busy = new Set();
  for (const { round, chunk } of pendingChunks(batch)) {
    const job = await queue.getJob(bulkChunkJobId(batch._id, round, chunk));
    if (!job) {
      if (oneAtATime && busy.has(round)) continue;
      await enqueueBulkChunk(batch._id, round, chunk);
      out.readded += 1;
      busy.add(round);
      continue;
    }
    if (ENDED_STATES.includes(await job.getState())) {
      // failChunkPending chains the round's next chunk itself
      await bulkBooking.failChunkPending(batch._id, { chunk, round }, { now: () => now });
      out.failedChunks += 1;
      busy.add(round);
      continue;
    }
    // Any other state will still run: leave it
    busy.add(round);
  }
  // Nothing left open, yet the batch never closed (a run died between its last record and
  // the finish)
  if (!batch.items.some((i) => LIVE_ITEMS.includes(i.status))) {
    await bulkBooking.finishAndPublish(batch._id, { now: () => now });
  }
};

const sweepTenant = async ({ now, queue, out }) => {
  const batches = await CourierBatch.find({
    status: { $in: ["queued", "running"] },
    updatedAt: { $lt: new Date(now.getTime() - IDLE_MS) },
  })
    .limit(PER_TENANT)
    .lean();
  for (const batch of batches) {
    try {
      await sweepBatch(batch, { now, queue, out });
    } catch {
      // Fixed text and the id only: the error could echo a connection string
      console.warn(`[Courier:batch-sweep] batch failed batch=${batch._id}`);
    }
  }
};

async function runBatchSweep({ now = new Date(), redis, queue = courierQueue } = {}) {
  const out = { result: "done", tenants: 0, readded: 0, failedChunks: 0 };
  if (!(await acquireCronLock(LOCK_KEY, LOCK_SECONDS, redis ? { redis } : undefined))) {
    return { ...out, result: "locked" };
  }
  let ids = [];
  try {
    ids = await pollScheduler.pollEligibleTenants();
  } catch {
    console.warn("[Courier:batch-sweep] failed");
  }
  for (const tenantId of ids) {
    try {
      await runForTenant(tenantId, () => sweepTenant({ now, queue, out }));
      out.tenants += 1;
    } catch {
      console.warn("[Courier:batch-sweep] tenant failed");
    }
  }
  if (out.readded + out.failedChunks > 0) {
    console.log(`[Courier:batch-sweep] readded ${out.readded} failed ${out.failedChunks}`);
  }
  return out;
}

function scheduleBatchSweep() {
  const expr = process.env.COURIER_BATCH_SWEEP_CRON || "*/10 * * * *";
  if (expr === "off") return;
  cron.schedule(expr, () => runBatchSweep(), { timezone: "Asia/Dhaka" });
  console.log(`[Courier:batch-sweep] Scheduler registered — cron "${expr}"`);
}

module.exports = { LOCK_KEY, LOCK_SECONDS, IDLE_MS, runBatchSweep, scheduleBatchSweep };
