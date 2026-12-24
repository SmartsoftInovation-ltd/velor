// Read-only shipment queries for the dashboard: H7 list, H8 tab counts and H18 Needs Attention.
// None of these call Steadfast. Every read goes through the tenant plugin (find, countDocuments
// and aggregate are all scoped), so another store's shipments never appear.
const mongoose = require("mongoose");
const Shipment = require("../../models/shipment.model");
const { SHIPMENT_STATUSES } = require("./providers/CourierProvider");
const { SETTLEABLE } = require("./shipment.service");
const { escapeRegex } = require("../../utils/searchWords.util");
const { TAB_MATCH } = require("./courierReturn.service");
const { dateRangeMatch } = require("../../utils/dateRange.util");

const UNKNOWN_AFTER_MS = 30 * 60000;
const STALE_AFTER_MS = 45 * 24 * 3600000;
const FINAL = Shipment.FINAL_STATUSES;
const { ATTENTION_REASONS } = require("./attentionReasons");
// A request Steadfast approved or rejected, or one that left its list ("closed"), needs no one
const DONE_CANCEL_VERIFY = ["approved", "rejected", "closed"];

const RETURN_BUCKETS = { returning: "coming-back", returned: "received" };

const oid = (id) => new mongoose.Types.ObjectId(String(id));
const createdRange = (from, to) => dateRangeMatch({ from, to });
const before = (now, ms) => new Date(now.getTime() - ms);

/**
 * Free text over invoice, tracking code, consignment id (exact, digits only), name and phone.
 * Every regex is built from escaped input, so "q=.*" is a literal search. Phones are stored
 * normalised (01XXXXXXXXX), so a +880 / 880 prefix in the query is folded to the leading 0.
 */
const textMatch = (q) => {
  const text = q ? q.trim() : "";
  if (!text) return null;
  const rx = new RegExp(escapeRegex(text), "i");
  const digits = text.replace(/\D/g, "").replace(/^880/, "0");
  const digitsRx = digits.length >= 3 ? new RegExp(digits.split("").map(escapeRegex).join("\\D*")) : null;
  return {
    $or: [
      { invoice: rx },
      { trackingCode: rx },
      ...(/^\d+$/.test(text) ? [{ consignmentId: text }] : []),
      { "recipient.name": rx },
      ...(digitsRx ? [{ "recipient.phone": digitsRx }] : []),
    ],
  };
};

// Keyset page on _id, newest first: limit + 1 rows tell whether there is a next page
const page = async (filter, { cursor, limit }) => {
  const clauses = [filter, ...(cursor ? [{ _id: { $lt: oid(cursor) } }] : [])].filter((c) => Object.keys(c).length);
  const rows = await Shipment.find(clauses.length ? { $and: clauses } : {})
    .sort({ _id: -1 })
    .limit(limit + 1)
    .populate("createdBy", "name")
    .lean();
  const items = rows.slice(0, limit);
  return { items, nextCursor: rows.length > limit ? String(items[items.length - 1]._id) : null };
};

// Our own statuses, plus the buckets `returning` and `returned` that reuse the H17 tab filters
const statusClause = (status) => {
  const plain = status.filter((s) => !RETURN_BUCKETS[s]);
  const arms = [...(plain.length ? [{ status: { $in: plain } }] : []), ...status.filter((s) => RETURN_BUCKETS[s]).map((s) => TAB_MATCH[RETURN_BUCKETS[s]])];
  return arms.length === 1 ? arms[0] : { $or: arms };
};

/**
 * H7: this store's shipments, newest first. status is an array of our statuses (the
 * validator splits the comma list); from / to are on createdAt. Returns { items, nextCursor }.
 */
const listShipments = ({ status, q, from, to, batch, cursor, limit = 25 } = {}) => {
  const range = createdRange(from, to);
  const text = textMatch(q);
  const clauses = [
    ...(status?.length ? [statusClause(status)] : []),
    ...(range ? [{ createdAt: range }] : []),
    ...(batch ? [{ batch: oid(batch) }] : []),
    ...(text ? [text] : []),
  ];
  return page(clauses.length > 1 ? { $and: clauses } : (clauses[0] ?? {}), { cursor, limit });
};

// The six Needs Attention groups, in the ruling's order. Each is one plain filter.
const attentionArms = (now) => ({
  failed: { status: "failed" },
  stalled: { "reconcile.lastResult": "stalled", status: { $in: SETTLEABLE } },
  unknown: { status: "unknown_booking", createdAt: { $lt: before(now, UNKNOWN_AFTER_MS) } },
  exception: { status: "exception" },
  "provider-cancel-request": {
    "providerCancelRequest.externalId": { $type: "string" },
    "providerCancelRequest.verifyStatus": { $nin: DONE_CANCEL_VERIFY },
  },
  stale: { active: true, status: { $nin: FINAL }, createdAt: { $lt: before(now, STALE_AFTER_MS) } },
});

// Any shipment that needs attention: the H18 list without a reason, and the H8 attention count
const attentionMatch = (now = new Date()) => ({ $or: Object.values(attentionArms(now)) });

/**
 * One group only. An arm also excludes every earlier arm, so a shipment is listed under
 * exactly the reason attentionReasonOf gives it (a stalled booking older than 30 minutes is
 * "stalled", never also "unknown"), and the groups add up to the whole list.
 */
const reasonMatch = (reason, now = new Date()) => {
  const arms = attentionArms(now);
  const earlier = ATTENTION_REASONS.slice(0, ATTENTION_REASONS.indexOf(reason)).map((r) => arms[r]);
  return earlier.length ? { $and: [arms[reason], { $nor: earlier }] } : arms[reason];
};

// Pure: the same tests as the arms, first match wins; null when the shipment needs nothing
const attentionReasonOf = (s, now = new Date()) => {
  const created = s.createdAt ? new Date(s.createdAt) : null;
  const olderThan = (ms) => Boolean(created && created < before(now, ms));
  const pcr = s.providerCancelRequest;
  const tests = {
    failed: () => s.status === "failed",
    stalled: () => s.reconcile?.lastResult === "stalled" && SETTLEABLE.includes(s.status),
    unknown: () => s.status === "unknown_booking" && olderThan(UNKNOWN_AFTER_MS),
    exception: () => s.status === "exception",
    "provider-cancel-request": () => typeof pcr?.externalId === "string" && !DONE_CANCEL_VERIFY.includes(pcr.verifyStatus),
    stale: () => s.active === true && !FINAL.includes(s.status) && olderThan(STALE_AFTER_MS),
  };
  return ATTENTION_REASONS.find((r) => tests[r]()) ?? null;
};

/**
 * H8: { all, byStatus: {<status>: n}, attention }. from / to / batch narrow the status
 * counts only: attention is always the whole store, so it equals the H18 list (F16).
 */
const countShipments = async ({ from, to, batch, now = new Date() } = {}) => {
  const range = createdRange(from, to);
  const match = { ...(range ? { createdAt: range } : {}), ...(batch ? { batch: oid(batch) } : {}) };
  const [groups, attention] = await Promise.all([
    Shipment.aggregate([{ $match: match }, { $group: { _id: "$status", n: { $sum: 1 } } }]),
    Shipment.countDocuments(attentionMatch(now)),
  ]);
  const byStatus = Object.fromEntries(SHIPMENT_STATUSES.map((s) => [s, 0]));
  for (const g of groups) if (g._id in byStatus) byStatus[g._id] = g.n;
  const all = Object.values(byStatus).reduce((sum, n) => sum + n, 0);
  return { all, byStatus, attention };
};

/**
 * H18: shipments that need staff, newest first, each with its one reason, since (the last
 * error's time, else creation) and the reconcile tries so far.
 */
const listAttention = async ({ reason, cursor, limit = 25, now = new Date() } = {}) => {
  const filter = reason ? reasonMatch(reason, now) : attentionMatch(now);
  const { items, nextCursor } = await page(filter, { cursor, limit });
  return {
    items: items.map((s) => ({
      shipment: s,
      reason: attentionReasonOf(s, now),
      since: s.error?.at ?? s.createdAt,
      tries: s.reconcile?.tries ?? 0,
    })),
    nextCursor,
  };
};

module.exports = { listShipments, countShipments, listAttention, attentionMatch, attentionReasonOf, ATTENTION_REASONS };
