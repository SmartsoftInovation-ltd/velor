// Bulk booking (data-flow section 2): one bulk-chunk job books its chunk of a CourierBatch
// through the same lock, settle and lease steps as a single booking (Rulings: one booking
// path). Nothing here creates a booking Shipment or flips failed -> booking itself: that is
// lockNew / lockRetry in shipment.service.js.
const CourierBatch = require("../../models/courierBatch.model");
const Shipment = require("../../models/shipment.model");
const { customError } = require("../../lib/CustomError");
const { INTERNAL_ERROR_CODES, publicErrorCode } = require("./courierErrors");
const courierEvents = require("./courierEvents");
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
 * the item was really in. Returns false when no guard matched.
 */
const recordItem = async (batchId, orderId, { from, to, shipment, invoice, code = null, message = null }) => {
  const set = {
    "items.$.status": to,
    "items.$.code": code ?? null,
    // updateOne skips the schema's maxlength (F26)
    "items.$.message": message == null ? null : String(message).slice(0, MESSAGE_MAX),
  };
  if (shipment !== undefined) set["items.$.shipment"] = shipment;
  if (invoice !== undefined) set["items.$.invoice"] = invoice;

  for (const status of [].concat(from)) {
    const update = { $set: set };
    if (COUNT_OF[status] !== COUNT_OF[to]) {
      update.$inc = { [`counts.${COUNT_OF[status]}`]: -1, [`counts.${COUNT_OF[to]}`]: 1 };
    }
    const res = await CourierBatch.updateOne(
      { _id: batchId, items: { $elemMatch: { order: orderId, status } } },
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
const finishIfDone = (batchId, { now = () => new Date() } = {}) =>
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

const firstFieldMessage = (fields) => Object.values(fields || {})[0] ?? "Steadfast can't accept these details.";

// The item a settled shipment stands for: failed, still checked by reconcile, or booked.
const itemStatusOf = (shipment) => {
  if (!shipment || shipment.status === "failed") return "failed";
  if (shipmentService.SETTLEABLE.includes(shipment.status)) return "checking";
  return "booked";
};

/**
 * Locks one item's order. Returns { locked: { item, shipment, lease, input } } or
 * { outcome: { to, code, message } } when the item ends here without a Shipment of its own.
 */
const lockItem = async (item, { batchId, actor, now }) => {
  const opts = { source: "bulk", batch: batchId, leaseKind: "bulk", actor, now };
  try {
    if (item.retryOf) {
      const failed = await Shipment.findById(item.retryOf).lean();
      if (!failed || failed.status !== "failed" || String(failed.order) !== String(item.order)) {
        return { outcome: { to: "skipped", code: "SHIPMENT_EXISTS", message: "This order already has a shipment." } };
      }
      // The same document and the stored invoice (ADR-003), exactly as a staff retry
      const { p, input, mapped } = await shipmentService.prepareRetry(failed);
      if (!mapped.ok) {
        return { outcome: { to: "failed", code: "COURIER_VALIDATION_FAILED", message: firstFieldMessage(mapped.fields) } };
      }
      const { shipment, lease } = await shipmentService.lockRetry(failed, { input, mapped, codOriginal: p.codOriginal }, opts);
      return { locked: { item, shipment, lease, input } };
    }

    const p = await shipmentService.prepareBooking(item.order);
    if (!p.eligible) return { outcome: { to: "skipped", code: p.reasons[0].code, message: p.reasons[0].message } };
    if (!p.mapped.ok) {
      return { outcome: { to: "failed", code: "COURIER_VALIDATION_FAILED", message: firstFieldMessage(p.mapped.fields) } };
    }
    const { shipment, lease } = await shipmentService.lockNew(p, opts);
    return { locked: { item, shipment, lease, input: p.input } };
  } catch (err) {
    if (err instanceof customError && err.statusCode === 404) {
      return { outcome: { to: "skipped", code: "NOT_FOUND", message: "Order not found" } };
    }
    if (err instanceof customError && err.statusCode === 409) {
      return { outcome: { to: "skipped", code: "SHIPMENT_EXISTS", message: "This order already has a shipment." } };
    }
    if (isCoded(err) && err.code === "SHIPMENT_NOT_ELIGIBLE") {
      const reason = err.data?.reasons?.[0];
      return { outcome: { to: "skipped", code: reason?.code ?? err.code, message: reason?.message ?? err.message } };
    }
    // Anything else is a bug for this one order: it must not stop the rest of the chunk, and
    // the item still ends with a result. Fixed text only.
    console.warn(`[Courier:bulk] item lock failed batch=${batchId} order=${item.order}`);
    return { outcome: { to: "failed", code: "COURIER_UNAVAILABLE", message: "Could not prepare this booking. Try again." } };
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
    ({ ctx, provider } = await shipmentService.loadContext());
    await shipmentService.assertCanBook(ctx);
  } catch (err) {
    if (!isCoded(err)) throw err;
    for (const item of items) await record(item, "failed", { code: err.code, message: err.message });
    await finishAndPublish(batch._id, { now });
    return done("blocked", { code: err.code });
  }

  const actor = { id: batch.createdBy ?? null, name: null };
  const opts = { source: "bulk", actor, now };
  const locked = [];
  try {
    for (const item of items) {
      const { locked: l, outcome } = await lockItem(item, { batchId: batch._id, actor, now });
      if (outcome) {
        await record(item, outcome.to, { code: outcome.code, message: outcome.message });
        continue;
      }
      locked.push(l);
      await recordItem(batch._id, item.order, {
        from: PENDING, to: SENDING, shipment: l.shipment._id, invoice: l.input.invoice,
      });
    }

    if (locked.length > 0) await sendAndSettleChunk(locked, { ctx, provider, batchId: batch._id, opts, record });
  } finally {
    for (const l of locked) await shipmentService.releaseLease(l.shipment._id, l.lease);
  }

  await finishAndPublish(batch._id, { now });
  return done("processed");
};

// The chunk's one bulk request and the settle of every locked shipment in it.
const sendAndSettleChunk = async (locked, { ctx, provider, batchId, opts, record }) => {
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
          if (shipmentService.SETTLEABLE.includes(s?.status)) await shipmentService.scheduleSafely(s);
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
      if (settled.outcome === "unknown") await shipmentService.scheduleSafely(settled.shipment);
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
 * chunk could not settle it, or skipped, when a re-run skipped it) and tell the dashboards. Best effort, never throws.
 */
const recordReconciled = async (shipment) => {
  try {
    if (!shipment?.batch) return;
    const to = shipment.status === "failed"
      ? "failed"
      : shipmentService.SETTLEABLE.includes(shipment.status) ? null : "booked";
    // Stalled: still the reconcile's (or staff's) to settle
    if (to === null) return;
    // "skipped": the chunk locked this order but died before recording it, and a re-run then
    // skipped the order for its own shipment. Safe, because only this batch's chunk stamps
    // this batch on the order's shipment (review e).
    const moved = await recordItem(shipment.batch, shipment.order, {
      from: ["checking", SENDING, "skipped"],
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

module.exports = { chunkSize, recordItem, finishIfDone, processBulkChunk, recordReconciled };
