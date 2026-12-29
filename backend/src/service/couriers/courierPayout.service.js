// Steadfast payouts (FR-MN-1..4): the nightly and payment_request sync and the cached balance; and
// the COD reconciliation report with its CSV for every courier (PFR-MN1: Pathao's delivery fee,
// collected amount and payment invoice id come from its webhook). Runs inside a tenant. COD that
// counts as delivered is only what the courier confirmed: an approval-pending parcel is never in it
// (ADR-016). Nothing here logs a body, a key or an error object.
const mongoose = require("mongoose");
const Shipment = require("../../models/shipment.model");
const CourierPayout = require("../../models/courierPayout.model");
const { customError } = require("../../lib/CustomError");
const { dateRangeMatch } = require("../../utils/dateRange.util");
const { getTenantId } = require("../../tenancy/context");
const { publicErrorCode } = require("./courierErrors");
const shipmentService = require("./shipment.service");
const integrationState = require("./courierIntegrationState.service");

const PROVIDER = "steadfast";
const DEFAULT_MAX_PAGES = 10;
const DEFAULT_BALANCE_TTL_SEC = 300;
const CSV_CAP = 10000;
const CSV_PAGE = 1000;
const UNPAID_WINDOW_MS = 30 * 24 * 3600000;
const UNPAID_LIMIT = 50;
// Not yet a parcel Steadfast has: no COD to reconcile
const UNBOOKED = ["booking", "unknown_booking", "failed"];
const CONFIRMED = ["delivered", "partially_delivered"];
// Errors that say the whole integration cannot call Steadfast right now. Same account stops as
// ACCOUNT_CODES in shipmentSync.service.js and RELEASE_CODES in courierReturn.service.js; keep all in step
const STOP_CODES = ["COURIER_AUTH_FAILED", "COURIER_ACCOUNT_RESTRICTED", "COURIER_RATE_LIMITED", "COURIER_SUSPENDED", "COURIER_NOT_CONFIGURED"];
// Courier and Quoted charge go last, so the first eight columns keep their place for old sheets
const CSV_HEADER = ["Invoice", "Consignment", "Status", "COD", "Collected", "Delivery charge", "Payment", "Paid at", "Courier", "Quoted charge"];

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const redis = () => require("../../config/redis.config").cache;

// ---- sync -----------------------------------------------------------------------------------

// Our shipment for one payout parcel: by invoice (FR-MN-2), else by consignment id
const findShipment = async (parcel) => {
  let shipment = null;
  if (parcel.invoice) shipment = await Shipment.findOne({ provider: PROVIDER, invoice: parcel.invoice }).select("_id payout").lean();
  if (!shipment && parcel.consignmentId) shipment = await Shipment.findOne({ provider: PROVIDER, consignmentId: String(parcel.consignmentId) }).select("_id payout").lean();
  return shipment;
};

const matchParcels = async (payout, parcels) => {
  const seen = new Set();
  for (const parcel of parcels) {
    const shipment = await findShipment(parcel);
    if (!shipment || seen.has(String(shipment._id))) continue;
    seen.add(String(shipment._id));
    // Only when not already set to this payout
    await Shipment.updateOne(
      { _id: shipment._id, $or: [{ payout: null }, { "payout.payoutId": { $ne: payout._id } }] },
      { $set: { payout: { payoutId: payout._id, paymentId: payout.paymentId, paidAt: payout.paidAt ?? null } } },
    );
  }
  return seen.size;
};

// Writes the list row. Returns the stored payout, whether it was new and whether its detail needs no new read.
const upsertRow = async (row, at) => {
  const existing = await CourierPayout.findOne({ provider: PROVIDER, paymentId: row.paymentId }).lean();
  const fields = {
    amount: row.amount, charges: row.charges, total: row.total, dueBills: row.dueBills, paidBills: row.paidBills,
    method: row.method ?? null, statusLabel: row.statusLabel ?? null,
    readyAt: row.readyAt ?? null, paidAt: row.paidAt ?? null,
    syncedAt: at,
    raw: row,
  };
  const payout = await CourierPayout.findOneAndUpdate(
    { provider: PROVIDER, paymentId: row.paymentId },
    {
      $set: fields,
      // Steadfast's creation time is read once: later lists may differ, and the 30-day window keys on it
      $setOnInsert: { parcels: [], matchedShipments: 0, providerCreatedAt: row.providerCreatedAt ?? row.readyAt ?? row.paidAt ?? at },
    },
    { upsert: true, new: true },
  ).lean();
  // The payout moved from ready to paid: keep the paid date on its shipments in step
  const paidChanged = existing && String(existing.paidAt ?? "") !== String(payout.paidAt ?? "");
  if (paidChanged) await Shipment.updateMany({ "payout.payoutId": payout._id }, { $set: { "payout.paidAt": payout.paidAt ?? null } });
  // Nothing to read again: it holds parcels, or its detail came back empty at this very status
  const settled = Boolean(existing?.parcels?.length) || (existing?.detailStatus ?? null) === (row.statusLabel ?? "");
  return { payout, created: !existing, hadParcels: settled };
};

/**
 * Pages Steadfast's payout list (newest first) until a page holds a payout we already have with
 * its parcels, the list ends, or maxPages. Each new payout gets its parcels read once and matched.
 */
const syncPayouts = async ({ now = () => new Date(), maxPages = DEFAULT_MAX_PAGES } = {}) => {
  const { ctx, provider } = await shipmentService.loadContext();
  await integrationState.assertCanCall(PROVIDER);
  const pctx = shipmentService.providerCtx(ctx);
  const totals = { fetched: 0, created: 0, detailed: 0, matched: 0 };
  // Payouts stored as ready must be seen again to learn they were paid, so the walk goes on until
  // every recent unpaid one has been listed (bounded: 50 payouts, last 30 days)
  const waiting = new Set((await CourierPayout.find({
    provider: PROVIDER, paidAt: null, providerCreatedAt: { $gte: new Date(now().getTime() - UNPAID_WINDOW_MS) },
  }).sort({ providerCreatedAt: -1 }).limit(UNPAID_LIMIT).select("paymentId").lean()).map((p) => p.paymentId));

  const cutoff = now().getTime() - UNPAID_WINDOW_MS;
  let pastWindow = false;
  for (let page = 1; page <= maxPages; page += 1) {
    const { items, hasMore } = await provider.listPayouts(pctx, { page });
    if (page === 1) await shipmentService.recordProviderSuccess();
    let known = false;
    let oldest = Infinity;
    for (const row of items) {
      totals.fetched += 1;
      const listedAt = row.providerCreatedAt ?? row.readyAt ?? row.paidAt;
      if (listedAt) oldest = Math.min(oldest, new Date(listedAt).getTime());
      waiting.delete(row.paymentId);
      let { payout, created, hadParcels } = await upsertRow(row, now());
      if (created) totals.created += 1;
      if (hadParcels) {
        known = true;
        continue;
      }
      const detail = await provider.getPayout(pctx, payout.paymentId);
      // A failed read (a 404 comes back as null) skips this payout; it is not marked read, so the next sync retries
      if (!detail) continue;
      totals.detailed += 1;
      payout = await CourierPayout.findOneAndUpdate(
        { _id: payout._id },
        { $set: { parcels: detail.parcels, detailStatus: payout.statusLabel ?? "" } },
        { new: true },
      ).lean();
      const matched = await matchParcels(payout, detail.parcels);
      await CourierPayout.updateOne({ _id: payout._id }, { $set: { matchedShipments: matched } });
      totals.matched += matched;
    }
    if ((known && waiting.size === 0) || !hasMore) break;
    // The list is newest first: past the window every watched payout should have been listed
    if (oldest < cutoff) {
      pastWindow = true;
      break;
    }
  }
  // A watched payout the list no longer shows: one direct read each, not a walk to maxPages.
  // It is read again on the next sync (no stamp): syncs are nightly or per payment_request, so that
  // is about one call a day per vanished payout until it leaves the 30-day window.
  if (pastWindow) {
    for (const paymentId of waiting) {
      let detail;
      try {
        detail = await provider.getPayout(pctx, paymentId);
      } catch (err) {
        // Auth, restriction or a pause hits every read: stop and let the job defer
        if (STOP_CODES.includes(err?.code)) throw err;
        console.warn("[Courier:payouts] direct payout read failed");
        continue;
      }
      totals.detailed += 1;
      // An unrecognised body reads as no parcels: never let it wipe what is stored
      if (!detail?.parcels?.length) continue;
      const stored = await CourierPayout.findOneAndUpdate({ provider: PROVIDER, paymentId }, { $set: { parcels: detail.parcels, syncedAt: now() } }, { new: true }).lean();
      if (stored) totals.matched += await matchParcels(stored, detail.parcels);
    }
  }
  return totals;
};

// ---- F1 balance -------------------------------------------------------------------------------

const balanceKey = () => `p:courier:balance:${getTenantId()}`;
const balanceTtl = () => Number(process.env.COURIER_BALANCE_CACHE_SEC) || DEFAULT_BALANCE_TTL_SEC;

const readCache = async () => {
  try {
    const raw = await redis().get(balanceKey());
    const hit = raw ? JSON.parse(raw) : null;
    return hit && Number.isFinite(hit.balance) ? hit : null;
  } catch {
    return null; // a cache error never blocks the answer
  }
};

/** The Steadfast balance, cached per store. Redis errors call through. A failed read is COURIER_UNAVAILABLE. */
const balance = async ({ now = () => new Date() } = {}) => {
  const { ctx, provider } = await shipmentService.loadContext();
  // Before the cache: a paused or failed store gets its coded error, not a number it can no longer trust
  await integrationState.assertCanCall(PROVIDER);
  const cached = await readCache();
  if (cached) return { balance: cached.balance, cachedAt: cached.cachedAt };
  let result;
  try {
    result = await provider.getBalance(shipmentService.providerCtx(ctx));
  } catch (err) {
    if (err instanceof customError && typeof err.code === "string") {
      // Internal codes never reach the client
      if (publicErrorCode(err.code) !== err.code) throw new customError("Steadfast balance unavailable", 502, publicErrorCode(err.code));
      throw err;
    }
    throw new customError("Steadfast balance unavailable", 502, "COURIER_UNAVAILABLE");
  }
  if (!Number.isFinite(result?.balance)) throw new customError("Steadfast balance unavailable", 502, "COURIER_UNAVAILABLE");
  await shipmentService.recordProviderSuccess();
  const value = { balance: round2(result.balance), cachedAt: now().toISOString() };
  try {
    await redis().set(balanceKey(), JSON.stringify(value), "EX", balanceTtl());
  } catch {
    // not cached; the next call asks again
  }
  return value;
};

// ---- F4 COD report ----------------------------------------------------------------------------

// Every courier's parcels unless `provider` names one
const baseMatch = ({ from, to, provider = null } = {}) => {
  const range = dateRangeMatch({ from, to });
  return { ...(provider ? { provider } : {}), status: { $nin: UNBOOKED }, ...(range ? { createdAt: range } : {}) };
};

// What the courier confirmed collecting on a delivered parcel
const collectedOf = (s) => (CONFIRMED.includes(s.status) ? s.codCollected ?? s.codAmount : null);
// Paid by the courier: a Steadfast payout marked paid, or a Pathao payment invoice (order.paid)
const paidAtOf = (s) => s.payout?.paidAt ?? s.payment?.paidAt ?? null;

/**
 * Sums over the shipments created in [from, to]; every figure rounded to 2 decimals. Outstanding
 * leaves out a migrated parcel that finished before the switch (importedFinal) more than the
 * payout-sync window ago and was never matched to a paid payout: payout sync only re-reads that
 * window, so its money cannot be reconciled. That amount is returned as `unreconciled`.
 */
const codSummary = async ({ from, to, provider = null, now = new Date() } = {}) => {
  // Payout sync re-reads unpaid payouts of the last UNPAID_WINDOW_MS only: a parcel that finished
  // before that window opened predates payout sync and can never be matched now
  const syncedSince = new Date(now.getTime() - UNPAID_WINDOW_MS);
  const groups = await Shipment.aggregate([
    { $match: baseMatch({ from, to, provider }) },
    {
      $group: {
        _id: {
          status: "$status",
          paid: { $ne: [{ $ifNull: ["$payout.paidAt", { $ifNull: ["$payment.paidAt", null] }] }, null] },
          imported: {
            $and: [
              { $eq: [{ $ifNull: ["$importedFinal", false] }, true] },
              // A missing finalAt ($ifNull to epoch) counts as before the window
              { $lt: [{ $ifNull: ["$sync.finalAt", new Date(0)] }, syncedSince] },
            ],
          },
        },
        count: { $sum: 1 },
        cod: { $sum: "$codAmount" },
        collected: { $sum: { $ifNull: ["$codCollected", "$codAmount"] } },
        charges: { $sum: "$deliveryCharge" },
        quoted: { $sum: "$quote.finalPrice" },
      },
    },
  ]);
  const sum = { booked: 0, awaitingApproval: 0, delivered: 0, paidOut: 0, deliveryCharges: 0, quotedCharges: 0, unreconciled: 0 };
  const counts = { booked: 0, delivered: 0, paidOut: 0 };
  for (const g of groups) {
    const { status, paid, imported } = g._id;
    sum.booked += g.cod;
    counts.booked += g.count;
    sum.deliveryCharges += g.charges;
    sum.quotedCharges += g.quoted;
    if (status === "awaiting_approval") sum.awaitingApproval += g.cod;
    if (CONFIRMED.includes(status)) {
      sum.delivered += g.collected;
      counts.delivered += g.count;
      if (paid) {
        sum.paidOut += g.collected;
        counts.paidOut += g.count;
      } else if (imported) {
        // Finished before the switch and before the payout-sync window: never "outstanding"
        sum.unreconciled += g.collected;
      }
    }
  }
  return {
    booked: round2(sum.booked),
    awaitingApproval: round2(sum.awaitingApproval),
    delivered: round2(sum.delivered),
    paidOut: round2(sum.paidOut),
    outstanding: round2(round2(sum.delivered) - round2(sum.paidOut) - round2(sum.unreconciled)),
    deliveryCharges: round2(sum.deliveryCharges),
    // What the quotes said before booking, over the parcels that had one (Pathao)
    quotedCharges: round2(sum.quotedCharges),
    // Delivered COD left out of outstanding because it predates payout sync (the dashboard says so)
    unreconciled: round2(sum.unreconciled),
    counts,
  };
};

const rowOf = (s) => ({
  id: String(s._id),
  invoice: s.invoice,
  consignmentId: s.consignmentId ?? null,
  status: s.status,
  cod: round2(s.codAmount),
  collected: collectedOf(s) === null ? null : round2(collectedOf(s)),
  deliveryCharge: s.deliveryCharge === null || s.deliveryCharge === undefined ? null : round2(s.deliveryCharge),
  quotedCharge: typeof s.quote?.finalPrice === "number" ? round2(s.quote.finalPrice) : null,
  // Steadfast's payout id, else Pathao's payment invoice id
  payment: s.payout?.paymentId ?? s.payment?.invoiceId ?? null,
  paidAt: paidAtOf(s),
  provider: s.provider ?? PROVIDER,
});

/** One keyset page of report rows, newest first. */
const codRows = async ({ from, to, provider = null, cursor, limit = 25 } = {}) => {
  const match = baseMatch({ from, to, provider });
  if (cursor) match._id = { $lt: new mongoose.Types.ObjectId(String(cursor)) };
  const rows = await Shipment.find(match).sort({ _id: -1 }).limit(limit + 1).lean();
  const items = rows.slice(0, limit);
  return { items: items.map(rowOf), nextCursor: rows.length > limit ? String(items[items.length - 1]._id) : null };
};

/** Every row for the CSV, up to the cap. truncated is true when more were left out. */
const codRowsAll = async ({ from, to, provider = null, cap = CSV_CAP } = {}) => {
  const rows = [];
  let cursor;
  for (;;) {
    const page = await codRows({ from, to, provider, cursor, limit: Math.min(CSV_PAGE, cap - rows.length) });
    rows.push(...page.items);
    if (!page.nextCursor) return { rows, truncated: false };
    if (rows.length >= cap) return { rows, truncated: true };
    cursor = page.nextCursor;
  }
};

// A spreadsheet runs a cell that starts with one of these: a leading ' keeps it text
const FORMULA_START = /^[=+\-@\t\r]/;
// numeric: an amount is not text a spreadsheet runs, so a negative one keeps its sign
const cell = (value, { numeric = false } = {}) => {
  const text = value === null || value === undefined ? "" : String(value);
  return `"${(!numeric && FORMULA_START.test(text) ? `'${text}` : text).replace(/"/g, '""')}"`;
};
const NUM = { numeric: true };
const money = (n) => (n === null || n === undefined ? "" : Number(n).toFixed(2));
const when = (d) => (d ? new Date(d).toISOString() : "");

/** The report as CSV: a fixed header, then every cell quoted with formula starts neutralised; "\r\n" line ends. */
const toCsv = (rows, { truncatedAt = null, unreconciled = 0 } = {}) => {
  const lines = [CSV_HEADER.join(",")];
  for (const r of rows) {
    lines.push([
      cell(r.invoice), cell(r.consignmentId), cell(r.status), cell(money(r.cod), NUM), cell(money(r.collected), NUM),
      cell(money(r.deliveryCharge), NUM), cell(r.payment), cell(when(r.paidAt)), cell(r.provider), cell(money(r.quotedCharge), NUM),
    ].join(","));
  }
  if (truncatedAt) lines.push(cell(`Truncated at ${truncatedAt} rows, narrow the date range`));
  // The totals on screen leave this out of Outstanding: say so where the file is read. The text has
  // no comma or quote, so it needs no quoting; the empty cells keep the row as wide as the header.
  if (unreconciled > 0) {
    lines.push(["Note", `Excludes ${unreconciled.toFixed(2)} BDT from parcels delivered before payout tracking started`, ...Array(CSV_HEADER.length - 2).fill("")].join(","));
  }
  return `${lines.join("\r\n")}\r\n`;
};

module.exports = { syncPayouts, balance, codSummary, codRows, codRowsAll, toCsv, CSV_CAP };
