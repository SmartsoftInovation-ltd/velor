// Bulk booking (data-flow section 2): one bulk-chunk job books its chunk of a CourierBatch
// through the same lock, settle and lease steps as a single booking (Rulings: one booking
// path). Nothing here creates a booking Shipment or flips failed -> booking itself: that is
// lockNew / lockRetry in shipment.service.js.
const mongoose = require("mongoose");
const CourierBatch = require("../../models/courierBatch.model");
const Order = require("../../models/order.model");
const Shipment = require("../../models/shipment.model");
const { customError } = require("../../lib/CustomError");
const { enqueueBulkChunks } = require("../../queues/courier.queue");
const { INTERNAL_ERROR_CODES, publicErrorCode, notEligible, withData } = require("./courierErrors");
const {
  bookableStatuses, eligibilityReasons, buildBookingInput, uncertainFailureMatch,
} = require("./bookingInput");
const { resolveProvider } = require("./courierChoice");
const { getProvider } = require("./providers");
const { getTenantId, runForTenant } = require("../../tenancy/context");
const courierEvents = require("./courierEvents");
const { setAlert, clearAlert } = require("./courierIntegrationState.service");
const { mailAlert } = require("./courierAlertMail");
const shipmentService = require("./shipment.service");

const { COUNT_OF } = CourierBatch;
const MESSAGE_MAX = 500;
const LIVE = ["queued", "running"];
const FINISHED = ["completed", "completed_with_errors"];
// Item states used as recordItem guards. Named, not inline: lookupScoping.test.js reads every
// `from: "<literal>"` in src/ as an aggregation $lookup target.
const PENDING = "pending";
const SENDING = "sending";

// Read per call so an operator (and a test) can change it without a restart. ADR-014 allows 500.
const chunkSize = () => Math.min(500, Math.max(1, Number(process.env.COURIER_BULK_CHUNK_SIZE) || 100));
// A courier that books one order at a time (bulk "queued", Pathao): smaller chunks, so one job
// never holds hundreds of rate-limited calls (D7: Pathao's own bulk endpoint is not used).
const queuedChunkSize = () => Math.min(500, Math.max(1, Number(process.env.COURIER_QUEUED_CHUNK_SIZE) || 50));
const chunkSizeFor = (provider) => (provider.capabilities().bulk === "queued" ? queuedChunkSize() : chunkSize());
// Items of a queued chunk in flight at once; the provider's rate limiter paces them further. Only
// one chunk of a batch runs at a time (review H1), so a batch never has more than this in flight.
const QUEUED_CONCURRENCY = 2;
const isQueued = (providerName) => {
  try {
    return getProvider(providerName ?? "steadfast").capabilities().bulk === "queued";
  } catch {
    return false;
  }
};
// How many times one item may be held back by the local rate limiter (nothing sent) before the
// chunk leaves it pending for the job's next attempt (review H1)
const LIMITER_PASSES = 3;
const LIMITED_LOCALLY = "RATE_LIMITED_LOCAL";
const LIMITED = {
  code: LIMITED_LOCALLY,
  message: "Not sent yet: waiting for the courier's rate limit.",
  httpStatus: null,
};
// A stop true for every later order of the batch (the store's account, not the order)
const ACCOUNT_CODES = ["COURIER_AUTH_FAILED", "COURIER_ACCOUNT_RESTRICTED", "COURIER_RATE_LIMITED", "COURIER_NOT_CONFIGURED"];

// The answer for an invoice Steadfast left out of its reply: the parcel may exist, so reconcile asks.
const NOT_REPORTED = {
  outcome: "unknown",
  error: { code: "COURIER_UNAVAILABLE", message: "Steadfast did not report this parcel in its answer", fields: null, httpStatus: null },
};

const isCoded = (err) => err instanceof customError && typeof err.code === "string";

/**
 * Moves one order's item from `from` to `to`. Guarded by the item's current status, so a
 * re-run or a racing reconcile never moves an item twice. `from` may be a list (F3): each
 * value gets its own guarded update, in order, so the counter decremented is always the one
 * the item was really in. `match` adds fields the item must also have. Returns false when no
 * guard matched.
 */
const recordItem = async (batchId, orderId, {
  from, to, shipment, invoice, retryOf, code = null, message = null, match = {},
}) => {
  const set = {
    "items.$.status": to,
    "items.$.code": code ?? null,
    // updateOne skips the schema's maxlength (F26)
    "items.$.message": message == null ? null : String(message).slice(0, MESSAGE_MAX),
  };
  if (shipment !== undefined) set["items.$.shipment"] = shipment;
  if (invoice !== undefined) set["items.$.invoice"] = invoice;
  if (retryOf !== undefined) set["items.$.retryOf"] = retryOf;

  for (const status of [].concat(from)) {
    const update = { $set: set };
    if (COUNT_OF[status] !== COUNT_OF[to]) {
      update.$inc = { [`counts.${COUNT_OF[status]}`]: -1, [`counts.${COUNT_OF[to]}`]: 1 };
    }
    const res = await CourierBatch.updateOne(
      { _id: batchId, items: { $elemMatch: { ...match, order: orderId, status } } },
      update,
    );
    if (res.modifiedCount > 0) return true;
  }
  return false;
};

/**
 * Closes the batch once no item is pending or sending. "checking" items do not hold it open:
 * reconcile settles them later (Rulings). Returns the finished batch, or null.
 */
const finishIfDone = async (batchId, { now = () => new Date() } = {}) => {
  const batch = await closeIfDone(batchId, { now });
  if (batch) await rateAlert(batch, now());
  return batch;
};

// More than a fifth of a finished batch failing is worth the seller's attention (FR-OP-5)
const FAILURE_RATE_LIMIT = 0.2;
const rateAlert = async (batch, now) => {
  try {
    const failed = batch.counts?.failed ?? 0;
    if (batch.total > 0 && failed / batch.total > FAILURE_RATE_LIMIT) {
      // Only a new raise mails the owner (setAlert is true once per raise)
      if (await setAlert(batch.provider ?? "steadfast", "BULK_FAILURE_RATE", { now })) await mailAlert("BULK_FAILURE_RATE", { now });
    }
    else await clearAlert(batch.provider ?? "steadfast", "BULK_FAILURE_RATE");
  } catch {
    console.warn("[Courier:bulk] alert failed");
  }
};

const closeIfDone = (batchId, { now }) =>
  CourierBatch.findOneAndUpdate(
    { _id: batchId, status: { $in: LIVE }, "counts.pending": 0 },
    [{
      $set: {
        status: { $cond: [{ $gt: ["$counts.failed", 0] }, "completed_with_errors", "completed"] },
        finishedAt: now(),
      },
    }],
    { new: true },
  ).lean();

// A finished batch whose failed count changed later (a reconcile) re-reads its final status.
const refinish = (batchId) =>
  CourierBatch.updateOne(
    { _id: batchId, status: { $in: FINISHED } },
    [{ $set: { status: { $cond: [{ $gt: ["$counts.failed", 0] }, "completed_with_errors", "completed"] } } }],
  );

const finishAndPublish = async (batchId, { now }) => {
  const batch = (await finishIfDone(batchId, { now })) ?? (await CourierBatch.findById(batchId).lean());
  if (batch) await courierEvents.publishBatchProgress(batch);
  return batch;
};

/**
 * A courier that books one order at a time runs one chunk of a batch at a time (review H1): when a
 * chunk ends (done, blocked, or its pending items failed on the job's last attempt), the round's
 * next chunk that still has pending items is queued. The job id makes a second add a no-op. A
 * failed add is only logged: the batch sweeper queues a chunk with pending items and no job.
 */
const chainNextChunk = async (batchId, { chunk, round = 0 }) => {
  try {
    const batch = await CourierBatch.findById(batchId, { provider: 1, status: 1, tenantId: 1, items: 1 }).lean();
    if (!batch || !LIVE.includes(batch.status) || !isQueued(batch.provider)) return;
    const next = batch.items
      .filter((i) => (i.round ?? 0) === round && i.chunk > chunk && i.status === PENDING)
      .reduce((min, i) => (min === null || i.chunk < min ? i.chunk : min), null);
    if (next === null) return;
    const { enqueueBulkChunk } = require("../../queues/courier.queue");
    const tenantId = batch.tenantId ?? getTenantId();
    await runForTenant(String(tenantId), () => enqueueBulkChunk(batch._id, round, next));
  } catch {
    console.warn(`[Courier:bulk] next chunk enqueue failed batch=${batchId} round=${round}`);
  }
};

// The first field's message, else a refusal naming the batch's courier (review L6)
const firstFieldMessage = (fields, providerName) =>
  Object.values(fields || {})[0] ?? `${labelOf(providerName)} can't accept these details.`;
const labelOf = (name) => {
  try {
    return getProvider(name ?? "steadfast").label;
  } catch {
    return "The courier";
  }
};

// The item a settled shipment stands for: failed, still checked by reconcile, or booked.
const itemStatusOf = (shipment) => {
  if (!shipment || shipment.status === "failed") return "failed";
  if (shipmentService.SETTLEABLE.includes(shipment.status)) return "checking";
  return "booked";
};

const SHIPMENT_EXISTS = { to: "skipped", code: "SHIPMENT_EXISTS", message: "This order already has a shipment." };

// Another run of this same batch locked the order (a stalled job re-run racing the first, M8):
// that run claims and settles the item, so this one records nothing for it.
const heldByBatch = (shipment, batchId) =>
  Boolean(shipment?.active) && shipment.batch != null && String(shipment.batch) === String(batchId);

/**
 * Locks one item's order. Returns { locked: { item, shipment, lease, input } },
 * { outcome: { to, code, message, shipment? }, reconcile? } when the item ends here, or
 * { held: true } when another run of this batch holds the order.
 */
const lockItem = async (item, {
  batchId, actor, now, provider = "steadfast", overrides = {}, leaseKind = "bulk",
}) => {
  const opts = { source: "bulk", batch: batchId, leaseKind, actor, now, overrides };
  try {
    if (item.retryOf) {
      const failed = await Shipment.findById(item.retryOf).lean();
      if (heldByBatch(failed, batchId) && String(failed.order) === String(item.order)) return { held: true };
      if (!failed || failed.status !== "failed" || String(failed.order) !== String(item.order)) {
        return { outcome: SHIPMENT_EXISTS };
      }
      // The same document and the stored invoice (ADR-003), exactly as a staff retry
      const { p, input, mapped } = await shipmentService.prepareRetry(failed, overrides, { suggest: false });
      if (!mapped.ok) {
        return { outcome: { to: "failed", code: "COURIER_VALIDATION_FAILED", message: firstFieldMessage(mapped.fields, failed.provider) } };
      }
      const { shipment, lease } = await shipmentService.lockRetry(failed, { input, mapped, codOriginal: p.codOriginal }, opts);
      return { locked: { item, shipment, lease, input } };
    }

    const p = await shipmentService.prepareBooking(item.order, overrides, { provider, suggest: false });
    if (!p.eligible && heldByBatch(p.state?.activeShipment, batchId)) return { held: true };
    if (!p.eligible) return { outcome: { to: "skipped", code: p.reasons[0].code, message: p.reasons[0].message } };
    if (!p.mapped.ok) {
      return { outcome: { to: "failed", code: "COURIER_VALIDATION_FAILED", message: firstFieldMessage(p.mapped.fields, provider) } };
    }
    const { shipment, lease } = await shipmentService.lockNew(p, opts);
    return { locked: { item, shipment, lease, input: p.input } };
  } catch (err) {
    if (err instanceof customError && err.statusCode === 404) {
      return { outcome: { to: "skipped", code: "NOT_FOUND", message: "Order not found" } };
    }
    if (err instanceof customError && err.statusCode === 409) {
      // A lost lock race: the winner may be this batch's other run
      const active = await Shipment.findOne({ order: item.order, active: true }, { active: 1, batch: 1 }).lean();
      return heldByBatch(active, batchId) ? { held: true } : { outcome: SHIPMENT_EXISTS };
    }
    if (isCoded(err) && err.code === "SHIPMENT_NOT_ELIGIBLE") {
      const reason = err.data?.reasons?.[0];
      return { outcome: { to: "skipped", code: reason?.code ?? err.code, message: reason?.message ?? err.message } };
    }
    // Anything else is a bug for this one order: it must not stop the rest of the chunk, and
    // the item still ends with a result. Fixed text only.
    console.warn(`[Courier:bulk] item lock failed batch=${batchId} order=${item.order}`);
    const outcome = { to: "failed", code: "COURIER_UNAVAILABLE", message: "Could not prepare this booking. Try again." };
    // The lock wrote its shipment before the failing write (M7): it stays in "booking", never
    // sent. The item names it, so it follows the shipment once reconcile settles it.
    const left = err?.lockedShipmentId;
    if (!left) return { outcome };
    return { outcome: { ...outcome, shipment: left }, reconcile: { _id: left } };
  }
};

/**
 * Books one chunk of a batch (the bulk-chunk job). Only items still pending for this
 * {chunk, round} are touched, so a re-run never re-sends an order. Returns
 * { result, booked, failed, skipped, checking } with this run's tallies.
 */
const processBulkChunk = async (batchId, { chunk, round = 0 }, { now = () => new Date() } = {}) => {
  const tally = { booked: 0, failed: 0, skipped: 0, checking: 0 };
  const done = (result, extra = {}) => ({ result, ...tally, ...extra });

  const batch = await CourierBatch.findById(batchId).lean();
  if (!batch || batch.status === "cancelled") return done("skipped");
  if (batch.status === "queued") {
    await CourierBatch.updateOne({ _id: batch._id, status: "queued" }, { $set: { status: "running", startedAt: now() } });
  }

  const items = batch.items.filter((i) => i.chunk === chunk && (i.round ?? 0) === round && i.status === "pending");
  if (items.length === 0) {
    await finishIfDone(batch._id, { now });
    // A re-run of a chunk that ended before it could queue the next one
    await chainNextChunk(batch._id, { chunk, round });
    return done("done");
  }

  const record = async (item, to, fields = {}) => {
    const moved = await recordItem(batch._id, item.order, { from: fields.from ?? PENDING, to, ...fields });
    if (moved && tally[to] !== undefined) tally[to] += 1;
    return moved;
  };

  // An account-level stop before the send: no lock, no Shipment, no HTTP (Rulings)
  let ctx;
  let provider;
  try {
    ({ ctx, provider } = await shipmentService.loadContext(batch.provider ?? "steadfast"));
    await shipmentService.assertCanBook(ctx);
  } catch (err) {
    if (!isCoded(err)) throw err;
    for (const item of items) await record(item, "failed", { code: err.code, message: err.message });
    await finishAndPublish(batch._id, { now });
    await chainNextChunk(batch._id, { chunk, round });
    return done("blocked", { code: err.code });
  }

  // A retry round books as the person who pressed Retry failed
  const actor = { id: (round > 0 ? batch.retriedBy : null) ?? batch.createdBy ?? null, name: null };
  const opts = { source: "bulk", actor, now };
  if (provider.capabilities().bulk === "queued") {
    const { leftPending } = await processQueuedChunk(items, {
      batch, ctx, provider, actor, now, opts, record,
    });
    await finishAndPublish(batch._id, { now });
    // Items the local rate limiter kept back were never sent: the job's next attempt books them
    // (BullMQ backoff); only once those attempts are spent do they fail, unsent (failChunkPending)
    if (leftPending > 0) throw new customError("Courier rate limit reached locally", 503, LIMITED_LOCALLY);
    await chainNextChunk(batch._id, { chunk, round });
    return done("processed");
  }
  const locked = [];
  // Shipments whose first reconcile is queued only once this run's leases are released (M1):
  // a reconcile due while the chunk still held the lease would be skipped as leased
  const toReconcile = [];
  try {
    for (const item of items) {
      const { locked: l, outcome, reconcile, held } = await lockItem(item, {
        batchId: batch._id, actor, now, provider: provider.name, overrides: batch.options ?? {},
      });
      if (held) continue;
      if (reconcile) toReconcile.push(reconcile);
      if (outcome) {
        await record(item, outcome.to, { code: outcome.code, message: outcome.message, shipment: outcome.shipment });
        continue;
      }
      const claimed = await recordItem(batch._id, item.order, {
        from: PENDING, to: SENDING, shipment: l.shipment._id, invoice: l.input.invoice,
      });
      if (!claimed) {
        // The item left "pending" after this run read the batch (the batch stopped because its
        // chunks could not all be queued): never send it. Its shipment fails. Retry failed skips
        // it as RETRY_EXISTING (its item holds no shipment, so H6 does not rebook it); it is
        // recovered from Ready to Ship or Needs Attention (Retry).
        await abandonLocked(l, { batchId: batch._id, opts });
        continue;
      }
      locked.push(l);
    }

    if (locked.length > 0) await sendAndSettleChunk(locked, { ctx, provider, batchId: batch._id, opts, record, toReconcile });
  } finally {
    for (const l of locked) await shipmentService.releaseLease(l.shipment._id, l.lease);
  }
  // Each courier's own follow-up: a reconcile, or the webhook wait for one that cannot look an
  // invoice up (never a reconcile, which could only re-send it, PTH-004)
  for (const s of toReconcile) await shipmentService.followUpUnknown(s, { now });

  await finishAndPublish(batch._id, { now });
  return done("processed");
};

/**
 * A chunk of a courier that books one order at a time (bulk "queued", Pathao): QUEUED_CONCURRENCY
 * workers each take the next pending item and run it through the single-booking steps (lock,
 * claim, one create_order under the provider's rate limiter, settle, release, follow-up). An
 * account-level stop ends the pool: items not yet locked fail with that code and no HTTP. An
 * uncertain item gets its courier's own follow-up (Pathao: the webhook wait), never a re-send.
 * An item the local rate limiter held back (thrown before any HTTP) is never failed: its shipment
 * is set aside as failed-unsent, the item goes back to pending as a retry of it and joins the queue
 * again; after LIMITER_PASSES it stays pending for the job's next attempt. Returns { leftPending }.
 */
const processQueuedChunk = async (items, {
  batch, ctx, provider, actor, now, opts, record,
}) => {
  const queue = [...items];
  let stopped = null;
  let leftPending = 0;
  const passes = new Map();
  const toReconcile = [];

  const settledItem = (item, shipment, error) => {
    if (!shipment) {
      return record(item, "failed", { from: SENDING, code: "COURIER_UNAVAILABLE", message: "The booking result could not be saved." });
    }
    const to = itemStatusOf(shipment);
    const err = to === "booked" ? null : (shipment?.error ?? error ?? null);
    return record(item, to, { from: SENDING, code: err?.code ? publicErrorCode(err.code) : null, message: err?.message ?? null });
  };

  // Nothing was sent: the shipment is set aside (failed, its code says unsent) and the item is
  // pending again as a retry of that same shipment and invoice (lockRetry on the next pass)
  const holdBack = async (l) => {
    await shipmentService.markFailed(l.shipment, LIMITED, opts);
    await recordItem(batch._id, l.item.order, {
      from: SENDING, to: PENDING, shipment: null, retryOf: l.shipment._id,
    });
    return { ...l.item, status: PENDING, retryOf: l.shipment._id };
  };

  // One locked, claimed item: one create_order, settled exactly as a single booking. Returns the
  // item to queue again when the local rate limiter held it back, else null.
  const sendOne = async (l) => {
    let result;
    try {
      result = await provider.book(
        shipmentService.providerCtx(ctx, l.shipment._id, { batchId: batch._id, background: true }),
        l.input,
      );
    } catch (err) {
      if (isCoded(err) && err.code === LIMITED_LOCALLY) return holdBack(l);
      if (isCoded(err) && !INTERNAL_ERROR_CODES.includes(err.code)) {
        // Thrown before the courier took anything (login, lockout, pause): failed, never unknown
        const s = await shipmentService.markFailed(l.shipment, { code: err.code, message: err.message, httpStatus: null }, opts);
        await settledItem(l.item, s);
        if (ACCOUNT_CODES.includes(err.code)) stopped = stopped ?? { code: err.code, message: err.message };
        return null;
      }
      // The request may have left: the courier may have the parcel
      const s = await shipmentService.markUnknown(l.shipment, { code: "COURIER_UNAVAILABLE", message: "Booking result unknown" }, opts);
      if (shipmentService.SETTLEABLE.includes(s?.status)) toReconcile.push(s);
      await settledItem(l.item, s);
      return null;
    }
    const settled = await shipmentService.settleResult(l.shipment, result, opts);
    if (settled.outcome === "unknown") toReconcile.push(settled.shipment);
    await settledItem(l.item, settled.shipment, settled.error);
    const code = result.outcome === "rejected" ? result.error?.code : null;
    if (code && ACCOUNT_CODES.includes(code)) stopped = stopped ?? { code, message: result.error.message };
    return null;
  };

  const runItem = async (item) => {
    if (stopped) {
      await record(item, "failed", { code: stopped.code, message: stopped.message });
      return;
    }
    const { locked: l, outcome, reconcile, held } = await lockItem(item, {
      batchId: batch._id, actor, now, provider: provider.name, overrides: batch.options ?? {}, leaseKind: "single",
    });
    if (held) return;
    if (reconcile) toReconcile.push(reconcile);
    if (outcome) {
      await record(item, outcome.to, { code: outcome.code, message: outcome.message, shipment: outcome.shipment });
      return;
    }
    // The account may have stopped while this item was locking: it fails without a send
    const claimed = !stopped && await recordItem(batch._id, item.order, {
      from: PENDING, to: SENDING, shipment: l.shipment._id, invoice: l.input.invoice,
    });
    if (!claimed) {
      if (stopped) {
        // Never sent: its shipment fails with the account's code, so Retry failed books it again
        await abandonLocked(l, { batchId: batch._id, opts, error: { ...stopped, httpStatus: null } });
        await record(item, "failed", { code: stopped.code, message: stopped.message, shipment: l.shipment._id });
        return;
      }
      await abandonLocked(l, { batchId: batch._id, opts });
      return;
    }
    let again = null;
    try {
      again = await sendOne(l);
    } catch {
      // The shipment keeps its nextAt, so the sweeper settles it later (Pathao: parked, never re-sent)
      console.warn(`[Courier:bulk] settle failed batch=${batch._id} shipment=${l.shipment._id}`);
    } finally {
      await shipmentService.releaseLease(l.shipment._id, l.lease);
    }
    if (!again) return;
    const n = (passes.get(String(item.order)) ?? 0) + 1;
    passes.set(String(item.order), n);
    if (n < LIMITER_PASSES && !stopped) queue.push(again);
    else leftPending += 1;
  };

  const worker = async () => {
    while (queue.length > 0) {
      const item = queue.shift();
      try {
        await runItem(item);
      } catch {
        // One order's bug never stops the rest of the chunk; the item stays for failChunkPending
        console.warn(`[Courier:bulk] item failed batch=${batch._id} order=${item.order}`);
      }
    }
  };
  await Promise.all(Array.from({ length: QUEUED_CONCURRENCY }, worker));
  // Each courier's own follow-up, once the item's lease is free (never a reconcile for Pathao)
  for (const s of toReconcile) await shipmentService.followUpUnknown(s, { now });
  return { leftPending };
};

const CHUNK_STOPPED_MESSAGE = "The booking stopped before this order was sent. Use Retry failed.";

/**
 * The chunk's job failed on its last attempt. Items still pending were never claimed, so nothing
 * was sent for them: they fail with a fixed message, and the batch can finish. "sending" items
 * are left alone, because a send may have left: reconcile owns them. Never throws.
 */
const failChunkPending = async (batchId, { chunk, round = 0 }, { now = () => new Date() } = {}) => {
  try {
    const batch = await CourierBatch.findById(batchId).lean();
    if (!batch) return;
    const pending = batch.items.filter((i) => i.chunk === chunk && (i.round ?? 0) === round && i.status === PENDING);
    for (const item of pending) {
      await recordItem(batch._id, item.order, {
        from: PENDING, to: "failed", code: "COURIER_UNAVAILABLE", message: CHUNK_STOPPED_MESSAGE,
      });
    }
    await finishAndPublish(batch._id, { now });
    await chainNextChunk(batch._id, { chunk, round });
  } catch {
    console.warn(`[Courier:bulk] could not fail the stopped chunk batch=${batchId}`);
  }
};

const NOT_SENT = { code: "COURIER_UNAVAILABLE", message: "The batch stopped before this order was sent.", httpStatus: null };

const abandonLocked = async (l, { batchId, opts, error = NOT_SENT }) => {
  try {
    await shipmentService.markFailed(l.shipment, error, opts);
  } catch {
    console.warn(`[Courier:bulk] abandon failed batch=${batchId} shipment=${l.shipment._id}`);
  } finally {
    await shipmentService.releaseLease(l.shipment._id, l.lease);
  }
};

// The chunk's one bulk request and the settle of every locked shipment in it. Shipments left
// for reconcile go into toReconcile; the caller schedules them after releasing the leases.
const sendAndSettleChunk = async (locked, { ctx, provider, batchId, opts, record, toReconcile }) => {
  const settledItem = (l, shipment, error) => {
    // The mark lost its conditional update and the shipment could not be read back: the item
    // still ends with a result, and an H6 retry of it meets the order's live shipment (409)
    if (!shipment) {
      return record(l.item, "failed", { from: SENDING, code: "COURIER_UNAVAILABLE", message: "The booking result could not be saved." });
    }
    const to = itemStatusOf(shipment);
    const err = to === "booked" ? null : (shipment?.error ?? error ?? null);
    return record(l.item, to, {
      from: SENDING,
      code: err?.code ? publicErrorCode(err.code) : null,
      message: err?.message ?? null,
    });
  };

  let results;
  try {
    results = await provider.bookMany(
      shipmentService.providerCtx(ctx, null, { batchId }),
      locked.map((l) => l.input),
    );
  } catch (err) {
    const known = isCoded(err) && !INTERNAL_ERROR_CODES.includes(err.code);
    for (const l of locked) {
      try {
        if (known) {
          // Account-level stops (401, 403, 429, suspension, key pause): Steadfast took nothing
          const s = await shipmentService.markFailed(l.shipment, { code: err.code, message: err.message, httpStatus: null }, opts);
          await settledItem(l, s);
        } else {
          // The request may have left: Steadfast may have the parcels, so reconcile decides
          const s = await shipmentService.markUnknown(l.shipment, { code: "COURIER_UNAVAILABLE", message: "Booking result unknown" }, opts);
          if (shipmentService.SETTLEABLE.includes(s?.status)) toReconcile.push(s);
          await settledItem(l, s);
        }
      } catch {
        // Same as a failed settle below: the sweeper's reconcile records the item later
        console.warn(`[Courier:bulk] settle failed batch=${batchId} shipment=${l.shipment._id}`);
      }
    }
    return;
  }

  for (const l of locked) {
    try {
      const r = results[l.input.invoice] ?? NOT_REPORTED;
      const settled = await shipmentService.settleResult(l.shipment, r, opts);
      // A duplicate invoice lands here too, so reconcile adopts the parcel by invoice
      if (settled.outcome === "unknown") toReconcile.push(settled.shipment);
      await settledItem(l, settled.shipment, settled.error);
    } catch {
      // The shipment keeps its nextAt, so the sweeper hands it to reconcile, which records
      // the item later (from "sending"). The rest of the chunk still settles.
      console.warn(`[Courier:bulk] settle failed batch=${batchId} shipment=${l.shipment._id}`);
    }
  }
};

/**
 * Reconcile settled a bulk shipment later: move its item out of checking (or sending, when the
 * chunk could not settle it, or skipped, when a re-run skipped it) and tell the dashboards.
 * A booked shipment also moves an item still pending (a run locked the order and died before
 * claiming it, M8) or failed (failChunkPending or a lock-step write failed while the shipment
 * was locked, M7), but only an item that names no shipment or this one. Best effort, never throws.
 */
const recordReconciled = async (shipment) => {
  try {
    // Without an order no item can match, and the unknown_booking move also needs the _id
    if (!shipment?.batch || !shipment.order) return;
    // Review L3: a shipment parked unknown_booking (the sweeper's reconcile, after a chunk died
    // before it could settle it) moves an item still "sending" to "checking", so the batch can
    // close and Retry failed is not refused BATCH_RUNNING for good
    if (shipment.status === "unknown_booking") {
      if (!shipment._id) return;
      const parked = await recordItem(shipment.batch, shipment.order, {
        from: SENDING, to: "checking", match: { shipment: { $in: [null, shipment._id] } }, shipment: shipment._id, invoice: shipment.invoice,
      });
      if (!parked) return;
      await finishIfDone(shipment.batch);
      await refinish(shipment.batch);
      const batch = await CourierBatch.findById(shipment.batch).lean();
      if (batch) await courierEvents.publishBatchProgress(batch);
      return;
    }
    const to = shipment.status === "failed"
      ? "failed"
      : shipmentService.SETTLEABLE.includes(shipment.status) ? null : "booked";
    // Still in flight ("booking"): its own run settles it
    if (to === null) return;
    // "skipped": the chunk locked this order but died before recording it, and a re-run then
    // skipped the order for its own shipment. Safe, because only this batch's chunk stamps
    // this batch on the order's shipment (review e).
    const booked = to === "booked";
    const moved = await recordItem(shipment.batch, shipment.order, {
      from: booked ? ["checking", SENDING, "skipped", "failed", PENDING] : ["checking", SENDING, "skipped"],
      match: booked ? { shipment: { $in: [null, shipment._id] } } : {},
      to,
      shipment: shipment._id,
      invoice: shipment.invoice,
      code: to === "failed" && shipment.error ? publicErrorCode(shipment.error.code) : null,
      message: to === "failed" ? shipment.error?.message ?? null : null,
    });
    if (!moved) return;
    // A "sending" item was still counted as pending, so the batch may finish only now
    await finishIfDone(shipment.batch);
    await refinish(shipment.batch);
    const batch = await CourierBatch.findById(shipment.batch).lean();
    if (batch) await courierEvents.publishBatchProgress(batch);
  } catch {
    console.warn(`[Courier:bulk] batch update failed batch=${shipment?.batch}`);
  }
};

const batchNotFound = () => new customError("Batch not found", 404);
const BATCH_RUNNING = [{ code: "BATCH_RUNNING", message: "This batch is still running." }];
const NO_FAILED_ITEMS = [{ code: "NO_FAILED_ITEMS", message: "Nothing failed in this batch." }];
const QUEUE_FAILED_MESSAGE = "Could not queue the booking. Try again.";

/**
 * The chunks of this round could not all be queued (H4 and H6 answer 502, Rulings). Every item
 * of the round still pending fails, and the batch with it, in one update: a chunk queued before
 * the failure then finds nothing pending and books nothing.
 */
const failUnqueued = async (batchId, round, { now }) => {
  const unqueued = { $and: [{ $eq: ["$$i.status", PENDING] }, { $eq: [{ $ifNull: ["$$i.round", 0] }, round] }] };
  const k = { $size: { $filter: { input: "$items", as: "i", cond: unqueued } } };
  await CourierBatch.updateOne({ _id: batchId }, [
    {
      $set: {
        status: "failed",
        finishedAt: now(),
        "counts.pending": { $subtract: ["$counts.pending", k] },
        "counts.failed": { $add: ["$counts.failed", k] },
      },
    },
    {
      $set: {
        items: {
          $map: {
            input: "$items",
            as: "i",
            in: {
              $cond: [
                unqueued,
                { $mergeObjects: ["$$i", { status: "failed", code: "COURIER_UNAVAILABLE", message: QUEUE_FAILED_MESSAGE }] },
                "$$i",
              ],
            },
          },
        },
      },
    },
  ]);
};

const enqueueOrFail = async (batch, round, { now }) => {
  try {
    // One order at a time (Pathao): only the first chunk now, each chunk queues the next (H1)
    await enqueueBulkChunks(batch, round, { firstOnly: isQueued(batch.provider) });
  } catch {
    console.warn(`[Courier:bulk] chunk enqueue failed batch=${batch._id} round=${round}`);
    await failUnqueued(batch._id, round, { now });
    throw new customError(QUEUE_FAILED_MESSAGE, 502, "COURIER_UNAVAILABLE");
  }
};

/**
 * Pre-checks the orders of one request in a few batched queries (Rulings): which can go in a
 * batch now, and why the others can't. Request order is kept; the worker re-checks each order.
 * Returns { accepted: [{ order, retryOf }], skipped: [{ orderId, reason, message }] }: the code plus
 * the sentence single booking would show, so the dashboard need not keep its own copy.
 */
const precheck = async (orderIds, ctx, provider, options = {}) => {
  const objectIds = orderIds.map((id) => new mongoose.Types.ObjectId(id));
  const [orders, active, failed, returned, uncertain] = await Promise.all([
    Order.find({ _id: { $in: objectIds } }).lean(),
    Shipment.find({ order: { $in: objectIds }, active: true }, { order: 1, status: 1 }).lean(),
    // The latest failed shipment per order: a retry item books it again on its own invoice
    Shipment.aggregate([
      // Only this courier's failure is retried in place (D8)
      { $match: { order: { $in: objectIds }, status: "failed", provider: provider.name } },
      { $sort: { createdAt: -1 } },
      { $group: { _id: "$order", shipment: { $first: "$_id" } } },
    ]),
    shipmentService.ordersWithReturns(objectIds),
    // Another courier's booking that could not be confirmed blocks this courier (M1)
    Shipment.find(
      { order: { $in: objectIds }, status: "failed", provider: { $ne: provider.name }, ...uncertainFailureMatch() },
      { order: 1, provider: 1, status: 1 },
    ).lean(),
  ]);
  const uncertainByOrder = new Map(uncertain.map((s) => [String(s.order), s]));
  const orderById = new Map(orders.map((o) => [String(o._id), o]));
  const activeByOrder = new Map(active.map((s) => [String(s.order), s]));
  const failedByOrder = new Map(failed.map((f) => [String(f._id), f.shipment]));
  const bookable = bookableStatuses(ctx.options.bookableFrom);

  const accepted = [];
  const skipped = [];
  for (const orderId of orderIds) {
    const order = orderById.get(orderId);
    if (!order) {
      skipped.push({ orderId, reason: "NOT_FOUND", message: "Order not found." });
      continue;
    }
    const reasons = eligibilityReasons(order, {
      bookable,
      activeShipment: activeByOrder.get(orderId) ?? null,
      failedShipment: null,
      uncertainShipment: uncertainByOrder.get(orderId) ?? null,
      returnReceived: returned.has(String(order._id)),
      provider: provider.name,
    });
    if (reasons.length > 0) {
      skipped.push({ orderId, reason: reasons[0].code, message: reasons[0].message });
      continue;
    }
    const { input } = buildBookingInput(order, ctx.options, options, { attempt: 1, capabilities: provider.capabilities() });
    if (!provider.toPayload(input, ctx).ok) {
      skipped.push({ orderId, reason: "INVALID_FIELDS", message: "Fix the highlighted shipping details first." });
      continue;
    }
    accepted.push({ order: order._id, retryOf: failedByOrder.get(orderId) ?? null });
  }
  return { accepted, skipped };
};

/**
 * H4: pre-checks up to 500 orders, saves a CourierBatch and queues its chunks. Locks nothing
 * and calls nobody: the chunks book in the worker. Returns { batch, total, skipped }.
 */
const startBulk = async (orderIds, {
  provider: requested = null, options = null, actor = null, now = () => new Date(),
} = {}) => {
  // The requested courier, or the store's default (D2); a batch books with one courier
  const name = await resolveProvider(requested);
  const { ctx, provider } = await shipmentService.loadContext(name);
  // Store-wide choices only a courier with pickup stores reads (Pathao)
  const batchOptions = provider.capabilities().stores && options ? { ...options } : null;
  // A paused or disabled store answers its own code, and no batch is made
  await shipmentService.assertCanBook(ctx);

  // The same order twice is one item (an id may differ only in case); skipped ids keep the
  // first spelling the client sent, so it can match them
  const spelling = new Map();
  for (const id of orderIds.map(String)) if (!spelling.has(id.toLowerCase())) spelling.set(id.toLowerCase(), id);
  const unique = [...spelling.keys()];
  const checked = await precheck(unique, ctx, provider, batchOptions ?? {});
  const { accepted } = checked;
  const skipped = checked.skipped.map((s) => ({ ...s, orderId: spelling.get(s.orderId) }));
  if (accepted.length === 0) {
    throw withData(new customError("None of these orders can be booked.", 422, "SHIPMENT_NOT_ELIGIBLE"), { reasons: [], skipped });
  }

  const size = chunkSizeFor(provider);
  const n = accepted.length;
  const batch = await CourierBatch.create({
    provider: provider.name,
    options: batchOptions,
    status: "queued",
    total: n,
    counts: { booked: 0, failed: 0, skipped: 0, pending: n, checking: 0 },
    orderIds: accepted.map((a) => a.order),
    chunkSize: size,
    chunks: Math.ceil(n / size),
    items: accepted.map((a, i) => ({ order: a.order, retryOf: a.retryOf, chunk: Math.floor(i / size), round: 0 })),
    createdBy: actor?.id ?? null,
    round: 0,
  });
  await enqueueOrFail(batch, 0, { now });
  return { batch: batch.toObject(), total: unique.length, skipped };
};

const getBatch = async (batchId) => {
  const batch = await CourierBatch.findById(batchId).lean();
  if (!batch) throw batchNotFound();
  return batch;
};

/**
 * H6: re-queues a finished batch's failed items as the next round, numbered into chunks from 0.
 * One conditional update guarded by the status and round it read, so of two parallel calls
 * only one wins; the other answers BATCH_RUNNING. Returns { batch, accepted }.
 */
const RETRYABLE = [...FINISHED, "failed"];

const retryFailed = async (batchId, { actor = null, now = () => new Date() } = {}) => {
  const batch = await getBatch(batchId);
  if (LIVE.includes(batch.status)) throw notEligible(BATCH_RUNNING);
  const failed = RETRYABLE.includes(batch.status) ? batch.items.filter((i) => i.status === "failed") : [];
  // A cancelled batch has nothing to retry either (no new reason code for it, Rulings)
  if (failed.length === 0) throw notEligible(NO_FAILED_ITEMS);

  const k = failed.length;
  const round = (batch.round ?? 0) + 1;
  const size = batch.chunkSize || chunkSize();
  const orders = failed.map((i) => i.order);
  // Only failed items move (nothing else touches a failed item of a finished batch), each from
  // the server's current copy, so a reconcile settling a checking item meanwhile is kept
  const retried = { $and: [{ $eq: ["$$i.status", "failed"] }, { $in: ["$$i.order", orders] }] };
  const updated = await CourierBatch.findOneAndUpdate(
    { _id: batch._id, status: batch.status, round: batch.round ?? 0 },
    [{
      $set: {
        items: {
          $map: {
            input: "$items",
            as: "i",
            in: {
              $cond: [
                retried,
                {
                  $mergeObjects: ["$$i", {
                    status: PENDING,
                    round,
                    chunk: { $floor: { $divide: [{ $indexOfArray: [orders, "$$i.order"] }, size] } },
                    // Its own failed shipment again (lockRetry), or the order's earlier one
                    retryOf: { $ifNull: ["$$i.shipment", { $ifNull: ["$$i.retryOf", null] }] },
                    code: null,
                    message: null,
                  }],
                },
                "$$i",
              ],
            },
          },
        },
        "counts.failed": { $subtract: ["$counts.failed", k] },
        "counts.pending": { $add: ["$counts.pending", k] },
        status: "queued",
        round,
        chunks: Math.ceil(k / size),
        finishedAt: null,
        retriedBy: actor?.id ?? null,
      },
    }],
    { new: true },
  ).lean();
  if (!updated) throw notEligible(BATCH_RUNNING);

  await enqueueOrFail(updated, round, { now });
  return { batch: updated, accepted: k };
};

module.exports = {
  chunkSize,
  queuedChunkSize,
  QUEUED_CONCURRENCY,
  LIMITER_PASSES,
  recordItem,
  chainNextChunk,
  isQueued,
  finishIfDone,
  finishAndPublish,
  processBulkChunk,
  failChunkPending,
  recordReconciled,
  startBulk,
  getBatch,
  retryFailed,
};
