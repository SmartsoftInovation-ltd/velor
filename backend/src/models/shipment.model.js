const mongoose = require("mongoose");
const { tenantPlugin } = require("../tenancy/tenantPlugin");
const { SHIPMENT_STATUSES } = require("../service/couriers/providers/CourierProvider");

const { ObjectId, Mixed } = mongoose.Schema.Types;

// A shipment in one of these statuses no longer holds the per-order booking lock
const INACTIVE_STATUSES = ["failed", "cancelled"];
const isActiveStatus = (status) => !INACTIVE_STATUSES.includes(status);
// The provider has given its last word: a later non-final answer never moves the shipment back
const FINAL_STATUSES = ["delivered", "partially_delivered", "cancelled"];

const shipmentSchema = new mongoose.Schema(
  {
    order: { type: ObjectId, ref: "Order", required: true },
    provider: { type: String, enum: ["steadfast", "pathao"], required: true },
    invoice: { type: String, required: true, maxlength: 100 },
    // 1, 2... a rebook after a Steadfast-side cancel uses invoice-R<attempt-1>
    attempt: { type: Number, required: true, default: 1, min: 1 },
    status: { type: String, enum: SHIPMENT_STATUSES, required: true, default: "booking" },
    active: { type: Boolean, required: true, default: true },
    providerStatus: { type: String, default: null },
    consignmentId: { type: String, default: null },
    trackingCode: { type: String, default: null },
    trackingLink: { type: String, default: null },

    // As sent to the provider (normalised)
    recipient: {
      type: new mongoose.Schema(
        {
          name: { type: String, required: true },
          phone: { type: String, required: true },
          altPhone: { type: String, default: null },
          email: { type: String, default: null },
          address: { type: String, required: true },
        },
        { _id: false },
      ),
      required: true,
    },
    codAmount: { type: Number, required: true, min: 0, max: 1000000 },
    codOverride: {
      type: new mongoose.Schema(
        {
          original: Number,
          reason: { type: String, maxlength: 250 },
          by: { type: ObjectId, ref: "User" },
        },
        { _id: false },
      ),
      default: null,
    },
    note: { type: String, maxlength: 480, default: null },
    itemDescription: { type: String, maxlength: 255, default: null },
    totalLot: { type: Number, default: null },
    deliveryType: { type: String, enum: ["home", "hub"], required: true, default: "home" },
    deliveryCharge: { type: Number, default: null },
    codCollected: { type: Number, default: null },

    payout: {
      type: new mongoose.Schema(
        { payoutId: { type: ObjectId, ref: "CourierPayout" }, paymentId: String, paidAt: Date },
        { _id: false },
      ),
      default: null,
    },
    cancelRequest: {
      type: new mongoose.Schema({ at: Date, by: { type: ObjectId, ref: "User" }, reason: String }, { _id: false }),
      default: null,
    },
    providerCancelRequest: {
      type: new mongoose.Schema(
        {
          externalId: String,
          reasonId: String,
          reason: String,
          note: String,
          verifyStatus: String,
          requestedAt: Date,
          syncedAt: Date,
        },
        { _id: false },
      ),
      default: null,
    },
    returnRequest: {
      type: new mongoose.Schema(
        {
          externalId: String,
          status: { type: String, enum: ["pending", "approved", "processing", "completed", "cancelled"] },
          reason: { type: String, maxlength: 500 },
          at: Date,
          by: { type: ObjectId, ref: "User" },
          syncedAt: Date,
        },
        { _id: false },
      ),
      default: null,
    },
    returnProgress: {
      type: new mongoose.Schema(
        {
          providerStatus: String,
          at: Date,
          // Pathao return detail
          stage: { type: String, enum: ["created", "in_transit", "received", "processing"] },
          returnConsignmentId: String,
          returnType: String,
          reason: String,
        },
        { _id: false },
      ),
      default: null,
    },
    serviceAlert: {
      type: new mongoose.Schema({ code: { type: String, default: null }, message: String, at: Date }, { _id: false }),
      default: null,
    },
    returnReceivedAt: { type: Date, default: null },

    batch: { type: ObjectId, ref: "CourierBatch", default: null },
    source: { type: String, enum: ["dashboard", "bulk", "legacy"], required: true, default: "dashboard" },
    // A migrated (022) parcel that had already finished before the switch: its COD predates payout
    // sync, so it is never "outstanding", and any return was handled on the old screen, so it is
    // never received again (final review I2/I3).
    importedFinal: { type: Boolean, default: false },
    error: {
      type: new mongoose.Schema(
        { code: String, message: String, fields: Mixed, httpStatus: { type: Number, default: null }, at: Date },
        { _id: false },
      ),
      default: null,
    },
    bookedAt: { type: Date, default: null },

    // default {} so a dotted $inc on reconcile.tries works on a fresh document
    reconcile: {
      type: new mongoose.Schema(
        {
          tries: { type: Number, default: 0 },
          lastAt: { type: Date, default: null },
          lastResult: { type: String, default: null },
          // When the next reconcile job is due; the sweeper re-enqueues a shipment whose time
          // has long passed (a lost Redis job) or that never got one
          nextAt: { type: Date, default: null },
          // When the sweeper last picked this shipment; it rotates the line so one row that
          // fails every time cannot be first at every sweep. nextAt stays the queued job's pointer.
          sweptAt: { type: Date, default: null },
          // Exclusive hold while one run (booking, retry or reconcile) talks to Steadfast for
          // this shipment. A reconcile claims only a free or expired lease, so two runs can
          // never both ask "not found" and both re-send create_order (ADR-003).
          leaseUntil: { type: Date, default: null },
        },
        { _id: false },
      ),
      default: () => ({}),
    },
    sync: {
      type: new mongoose.Schema(
        {
          nextPollAt: { type: Date, default: null },
          lastPolledAt: { type: Date, default: null },
          // Last time a refresh stored Steadfast's tracking history (H12); H10 shows it
          trackingFetchedAt: { type: Date, default: null },
          lastWebhookAt: { type: Date, default: null },
          providerUpdatedAt: { type: Date, default: null },
          // Pathao: the time of the event that last set deliveryCharge, so an older fee never wins
          chargeAt: { type: Date, default: null },
          failures: { type: Number, default: 0 },
          stale: { type: Boolean, default: false },
          // When the parcel reached a final status; the poll stops a week later
          finalAt: { type: Date, default: null },
          // When a poll (or refresh) last changed the status, the return stage or the courier's
          // status text. With lastWebhookAt it tells a webhook courier's quiet parcel (Needs attention)
          lastStatusAt: { type: Date, default: null },
        },
        { _id: false },
      ),
      default: () => ({}),
    },
    createdBy: { type: ObjectId, ref: "User", default: null },

    // Pathao fields; absent on a Steadfast shipment
    storeId: { type: String, default: null },
    destination: {
      type: new mongoose.Schema(
        {
          cityId: { type: Number, default: null },
          zoneId: { type: Number, default: null },
          areaId: { type: Number, default: null },
          cityName: { type: String, default: null },
          zoneName: { type: String, default: null },
          areaName: { type: String, default: null },
          source: { type: String, enum: ["staff", "history", "auto", "pathao"] },
        },
        { _id: false },
      ),
      default: undefined,
    },
    weightKg: { type: Number, default: null },
    itemType: { type: String, enum: ["parcel", "document"], default: undefined },
    deliverySpeed: { type: String, enum: ["normal", "on_demand"], default: undefined },
    itemQuantity: { type: Number, min: 1, default: null },
    quote: {
      type: new mongoose.Schema(
        { finalPrice: Number, codPercentage: Number, planId: Number, at: Date },
        { _id: false },
      ),
      default: undefined,
    },
    payment: {
      type: new mongoose.Schema({ invoiceId: String, paidAt: Date }, { _id: false }),
      default: undefined,
    },
    flags: {
      type: new mongoose.Schema(
        { deliveryFailed: Boolean, exchange: Boolean, awaitsReturn: Boolean },
        { _id: false },
      ),
      default: undefined,
    },
    awaitingWebhookUntil: { type: Date, default: null },
    // The courier booked the parcel but saving the booking failed (FINALIZE_FAILED, review H2): its
    // answer is kept so the booking can be saved later and is never sent a second time
    pendingBooking: {
      type: new mongoose.Schema(
        {
          consignmentId: String,
          trackingCode: String,
          trackingLink: String,
          providerStatus: String,
          deliveryFee: Number,
          at: Date,
        },
        { _id: false },
      ),
      default: undefined,
    },
    statusRank: { type: Number, default: null },
  },
  { timestamps: true },
);

// Declared before the plugin, which prefixes tenantId. Partial, never sparse.
// The first one is the double-booking lock: one active shipment per order.
shipmentSchema.index({ order: 1 }, { unique: true, partialFilterExpression: { active: true } });
shipmentSchema.index({ provider: 1, invoice: 1 }, { unique: true });
shipmentSchema.index(
  { provider: 1, consignmentId: 1 },
  { unique: true, partialFilterExpression: { consignmentId: { $type: "string" } } },
);
shipmentSchema.index({ trackingCode: 1 });
shipmentSchema.index({ status: 1, createdAt: -1 });
shipmentSchema.index({ "sync.nextPollAt": 1 }, { partialFilterExpression: { active: true } });
// A cancelled parcel is not active, yet its return is still polled: the poll scheduler reads it here
shipmentSchema.index(
  { status: 1, "sync.nextPollAt": 1 },
  { name: "poll_cancelled", partialFilterExpression: { status: "cancelled" } },
);
// The reconcile sweeper reads across every store, so no tenantId bound applies. tenantId is last so the plugin leaves the index unprefixed (a prefixed one cannot serve
// a query without a tenant bound). Partial, so only open bookings are in it.
shipmentSchema.index(
  { "reconcile.nextAt": 1, tenantId: 1 },
  { partialFilterExpression: { status: { $in: ["booking", "unknown_booking"] } } },
);
shipmentSchema.index({ batch: 1 });
// Pathao: match order.created by merchant_order_id + store_id, only while the booking is open
shipmentSchema.index(
  { provider: 1, storeId: 1, invoice: 1, status: 1 },
  { partialFilterExpression: { status: { $in: ["booking", "unknown_booking"] } } },
);
// Pathao: the deadline job for items still awaiting their webhook
shipmentSchema.index({ awaitingWebhookUntil: 1 }, { partialFilterExpression: { awaitingWebhookUntil: { $type: "date" } } });
shipmentSchema.index(
  { "providerCancelRequest.verifyStatus": 1 },
  { partialFilterExpression: { "providerCancelRequest.externalId": { $type: "string" } } },
);
shipmentSchema.index({ createdAt: -1 });
// H19 overview: the daily booked series and the newest deliveries read these ranges
shipmentSchema.index({ bookedAt: -1 });
shipmentSchema.index({ "sync.finalAt": -1 });
// H7 / H18 keyset pages on _id (newest first). Prefixed with tenantId by the plugin, so a
// page walks only this store's shipments instead of the global _id index.
shipmentSchema.index({ _id: -1 });

shipmentSchema.plugin(tenantPlugin);

const Shipment = mongoose.models.Shipment || mongoose.model("Shipment", shipmentSchema);

module.exports = Shipment;
module.exports.INACTIVE_STATUSES = INACTIVE_STATUSES;
module.exports.isActiveStatus = isActiveStatus;
module.exports.FINAL_STATUSES = FINAL_STATUSES;
