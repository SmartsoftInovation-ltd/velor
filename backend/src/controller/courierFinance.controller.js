// /courier-finance (F1-F4). Business rules live in courierPayout.service; this file shapes the answers.
// Errors are thrown, never caught: the global handler sends their code and data.
const { asynchandeler } = require("../lib/asyncHandeler");
const { apiResponse } = require("../utils/apiResponse");
const { customError } = require("../lib/CustomError");
const { statusCodes } = require("../constant/constant");
const { hasPermission } = require("../middleware/checkPermission.middleware");
const { toShipmentDto } = require("../service/couriers/shipmentDto");
const { getProvider } = require("../service/couriers/providers");
const payoutService = require("../service/couriers/courierPayout.service");
const { dhakaDay } = require("../queues/courier.queue");
const Shipment = require("../models/shipment.model");
const CourierPayout = require("../models/courierPayout.model");

const PROVIDER = "steadfast";
const iso = (d) => (d ? new Date(d).toISOString() : null);
const dto = (req, shipment) => toShipmentDto(shipment, {
  provider: getProvider(PROVIDER),
  can: (moduleName, action) => hasPermission(req.user, moduleName, action),
});

const payoutItem = (p) => ({
  paymentId: p.paymentId,
  amount: p.amount ?? null,
  charges: p.charges ?? null,
  total: p.total ?? null,
  method: p.method ?? null,
  statusLabel: p.statusLabel ?? null,
  status: p.paidAt ? "paid" : "ready",
  readyAt: iso(p.readyAt),
  paidAt: iso(p.paidAt),
  matchedShipments: p.matchedShipments ?? 0,
});

// @desc  F1: the Steadfast balance, cached per store for five minutes
exports.balance = asynchandeler(async (req, res) => {
  const result = await payoutService.balance({});
  return apiResponse.sendSuccess(res, statusCodes.OK, "Balance", result);
});

// @desc  F2: payouts newest first (keyset on the Steadfast creation time)
exports.payouts = asynchandeler(async (req, res) => {
  const { status, from, to, cursor, limit } = req.query;
  const clauses = [{ provider: PROVIDER }];
  if (status === "paid") clauses.push({ paidAt: { $ne: null } });
  if (status === "ready") clauses.push({ paidAt: null });
  const range = {};
  if (from) range.$gte = from;
  if (to) range.$lte = to;
  if (Object.keys(range).length) clauses.push({ providerCreatedAt: range });
  if (cursor) {
    const [ms, id] = cursor.split(".");
    const at = new Date(Number(ms));
    clauses.push({ $or: [{ providerCreatedAt: { $lt: at } }, { providerCreatedAt: at, _id: { $lt: id } }] });
  }
  const [rows, last] = await Promise.all([
    CourierPayout.find({ $and: clauses }).sort({ providerCreatedAt: -1, _id: -1 }).limit(limit + 1).select("-parcels -raw").lean(),
    CourierPayout.findOne({ provider: PROVIDER }).sort({ syncedAt: -1 }).select("syncedAt").lean(),
  ]);
  const items = rows.slice(0, limit);
  const tail = items[items.length - 1];
  return apiResponse.sendSuccess(res, statusCodes.OK, "Payouts", {
    items: items.map(payoutItem),
    nextCursor: rows.length > limit ? `${new Date(tail.providerCreatedAt).getTime()}.${tail._id}` : null,
    lastSyncedAt: iso(last?.syncedAt),
  });
});

// @desc  F3: one payout with its parcels, each matched to our shipment or null
exports.payout = asynchandeler(async (req, res) => {
  const payout = await CourierPayout.findOne({ provider: PROVIDER, paymentId: req.params.paymentId }).select("-raw").lean();
  if (!payout) throw new customError("Payout not found", statusCodes.NOT_FOUND);
  const parcels = payout.parcels || [];
  const invoices = parcels.map((p) => p.invoice).filter(Boolean);
  const consignments = parcels.map((p) => p.consignmentId && String(p.consignmentId)).filter(Boolean);
  const shipments = parcels.length
    ? await Shipment.find({ provider: PROVIDER, $or: [{ invoice: { $in: invoices } }, { consignmentId: { $in: consignments } }] }).lean()
    : [];
  const byInvoice = new Map(shipments.map((s) => [s.invoice, s]));
  const byConsignment = new Map(shipments.filter((s) => s.consignmentId).map((s) => [s.consignmentId, s]));
  return apiResponse.sendSuccess(res, statusCodes.OK, "Payout", {
    payout: payoutItem(payout),
    parcels: parcels.map((p) => {
      const shipment = (p.invoice && byInvoice.get(p.invoice)) || (p.consignmentId && byConsignment.get(String(p.consignmentId))) || null;
      return {
        invoice: p.invoice ?? null,
        consignmentId: p.consignmentId ?? null,
        codAmount: p.codAmount ?? null,
        charge: p.charge ?? null,
        shipment: shipment ? dto(req, shipment) : null,
      };
    }),
  });
});

// The store's day, not UTC: a range ending 00:30 on 1 July in Dhaka is named for 1 July
const dayOf = (d) => (d ? dhakaDay(d) : "all");

// @desc  F4: the COD reconciliation (every courier, or `provider`), as JSON or as a CSV download
exports.codReport = asynchandeler(async (req, res) => {
  const { from, to, cursor, limit, format, provider = null } = req.query;
  if (format === "csv") {
    const cap = Number(process.env.COURIER_COD_CSV_CAP) || payoutService.CSV_CAP;
    const [{ rows, truncated }, { unreconciled }] = await Promise.all([
      payoutService.codRowsAll({ from, to, provider, cap }),
      payoutService.codSummary({ from, to, provider }),
    ]);
    res.status(statusCodes.OK);
    res.set("Content-Type", "text/csv; charset=utf-8");
    res.set("Content-Disposition", `attachment; filename="${provider ?? "courier"}-cod-${dayOf(from)}-${dayOf(to)}.csv"`);
    if (truncated) res.set("X-Truncated", "true");
    if (unreconciled > 0) res.set("X-Unreconciled", unreconciled.toFixed(2));
    return res.send(payoutService.toCsv(rows, { truncatedAt: truncated ? cap : null, unreconciled }));
  }
  const [summary, page] = await Promise.all([
    payoutService.codSummary({ from, to, provider }),
    payoutService.codRows({ from, to, provider, cursor, limit }),
  ]);
  return apiResponse.sendSuccess(res, statusCodes.OK, "COD report", { summary, items: page.items, nextCursor: page.nextCursor });
});
