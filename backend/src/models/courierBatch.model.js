const mongoose = require("mongoose");
const { tenantPlugin } = require("../tenancy/tenantPlugin");

const { ObjectId } = mongoose.Schema.Types;

const BATCH_STATUSES = ["queued", "running", "completed", "completed_with_errors", "failed", "cancelled"];
const MAX_ORDERS = 500;
const ITEM_STATUSES = ["pending", "sending", "booked", "failed", "skipped", "checking"];
// The counter an item status is tallied in; "sending" is still counted as pending.
const COUNT_OF = Object.freeze({
  pending: "pending",
  sending: "pending",
  booked: "booked",
  failed: "failed",
  skipped: "skipped",
  checking: "checking",
});

const itemSchema = new mongoose.Schema(
  {
    order: { type: ObjectId, ref: "Order", required: true },
    shipment: { type: ObjectId, ref: "Shipment", default: null },
    // set when the order's latest shipment had failed and this item retries it
    retryOf: { type: ObjectId, ref: "Shipment", default: null },
    invoice: { type: String, default: null },
    chunk: { type: Number, required: true },
    round: { type: Number, default: 0 },
    status: { type: String, enum: ITEM_STATUSES, default: "pending" },
    code: { type: String, default: null },
    message: { type: String, maxlength: 500, default: null },
  },
  { _id: false },
);

const courierBatchSchema = new mongoose.Schema(
  {
    provider: { type: String, enum: ["steadfast", "pathao"], required: true },
    status: { type: String, enum: BATCH_STATUSES, default: "queued" },
    // Pathao bulk defaults applied to every item of the batch; null for Steadfast
    options: {
      type: new mongoose.Schema(
        {
          storeId: { type: String },
          weightKg: { type: Number },
          itemType: { type: String, enum: ["parcel", "document"] },
          deliverySpeed: { type: String, enum: ["normal", "on_demand"] },
        },
        { _id: false },
      ),
      default: null,
    },
    total: { type: Number, default: 0 },
    counts: {
      type: new mongoose.Schema(
        {
          booked: { type: Number, default: 0 },
          failed: { type: Number, default: 0 },
          skipped: { type: Number, default: 0 },
          pending: { type: Number, default: 0 },
          checking: { type: Number, default: 0 },
        },
        { _id: false },
      ),
      default: () => ({}),
    },
    orderIds: {
      type: [{ type: ObjectId, ref: "Order" }],
      validate: {
        validator: (ids) => ids.length <= MAX_ORDERS,
        message: `At most ${MAX_ORDERS} orders per batch`,
      },
    },
    items: {
      type: [itemSchema],
      validate: {
        validator: (items) => items.length <= MAX_ORDERS,
        message: `At most ${MAX_ORDERS} orders per batch`,
      },
    },
    round: { type: Number, default: 0 },
    chunks: { type: Number, default: 0 },
    chunkSize: { type: Number, default: 100 },
    createdBy: { type: ObjectId, ref: "User" },
    // who pressed Retry failed for the current round; its chunks book as this user
    retriedBy: { type: ObjectId, ref: "User", default: null },
    startedAt: { type: Date, default: null },
    finishedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

courierBatchSchema.index({ createdAt: -1 });
courierBatchSchema.index({ status: 1 });

courierBatchSchema.plugin(tenantPlugin);

const CourierBatch = mongoose.models.CourierBatch || mongoose.model("CourierBatch", courierBatchSchema);

module.exports = CourierBatch;
module.exports.BATCH_STATUSES = BATCH_STATUSES;
module.exports.ITEM_STATUSES = ITEM_STATUSES;
module.exports.COUNT_OF = COUNT_OF;
module.exports.MAX_ORDERS = MAX_ORDERS;
