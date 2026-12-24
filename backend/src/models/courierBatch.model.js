const mongoose = require("mongoose");
const { tenantPlugin } = require("../tenancy/tenantPlugin");

const { ObjectId } = mongoose.Schema.Types;

const BATCH_STATUSES = ["queued", "running", "completed", "completed_with_errors", "failed", "cancelled"];
const MAX_ORDERS = 500;

const courierBatchSchema = new mongoose.Schema(
  {
    provider: { type: String, enum: ["steadfast"], required: true },
    status: { type: String, enum: BATCH_STATUSES, default: "queued" },
    total: { type: Number, default: 0 },
    counts: {
      type: new mongoose.Schema(
        {
          booked: { type: Number, default: 0 },
          failed: { type: Number, default: 0 },
          skipped: { type: Number, default: 0 },
          pending: { type: Number, default: 0 },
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
    chunkSize: { type: Number, default: 100 },
    createdBy: { type: ObjectId, ref: "User" },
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
