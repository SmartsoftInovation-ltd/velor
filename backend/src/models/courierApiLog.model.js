const mongoose = require("mongoose");
const { tenantPlugin } = require("../tenancy/tenantPlugin");

const { ObjectId, Mixed } = mongoose.Schema.Types;

// Read at require time: the TTL index is built from it, so a change needs a restart (and migration 021 sync)
const RETENTION_DAYS = Number(process.env.COURIER_LOG_RETENTION_DAYS) || 30;

const courierApiLogSchema = new mongoose.Schema(
  {
    provider: { type: String, required: true },
    operation: { type: String, required: true },
    method: String,
    path: String,
    httpStatus: { type: Number, default: null },
    ok: { type: Boolean, required: true },
    durationMs: Number,
    errorCode: { type: String, default: null },
    shipment: { type: ObjectId, ref: "Shipment", default: null },
    batch: { type: ObjectId, ref: "CourierBatch", default: null },
    // Callers pass these through courierLog.redact first; never headers
    request: { type: Mixed, default: null },
    response: { type: Mixed, default: null },
    attempt: { type: Number, default: 1 },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

// TTL stays unscoped: the tenant plugin leaves it alone
courierApiLogSchema.index({ createdAt: 1 }, { expireAfterSeconds: RETENTION_DAYS * 86400 });
courierApiLogSchema.index({ shipment: 1, createdAt: -1 });
courierApiLogSchema.index({ ok: 1, createdAt: -1 });

courierApiLogSchema.plugin(tenantPlugin);

module.exports = mongoose.models.CourierApiLog || mongoose.model("CourierApiLog", courierApiLogSchema);
module.exports.RETENTION_DAYS = RETENTION_DAYS;
