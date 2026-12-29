const mongoose = require("mongoose");
const { tenantPlugin } = require("../tenancy/tenantPlugin");

const { ObjectId, Mixed } = mongoose.Schema.Types;

const WEBHOOK_RESULTS = ["applied", "duplicate", "stale", "ignored", "unrecognised", "error", "unauthorized", null];

const courierWebhookEventSchema = new mongoose.Schema(
  {
    provider: { type: String, enum: ["steadfast", "pathao"], required: true },
    receivedAt: { type: Date, required: true, default: Date.now },
    authOk: { type: Boolean, default: null },
    signatureOk: { type: Boolean, default: null },
    dedupeKey: { type: String, required: true },
    headers: Mixed,
    body: Mixed,
    sourceIp: String,
    parsed: {
      type: new mongoose.Schema(
        {
          notificationType: String,
          consignmentId: String,
          invoice: String,
          status: String,
          deliveryCharge: Number,
          codAmount: Number,
          updatedAt: Date,
        },
        { _id: false },
      ),
    },
    result: { type: String, enum: WEBHOOK_RESULTS, default: null },
    error: String,
    shipment: { type: ObjectId, ref: "Shipment", default: null },
    processedAt: { type: Date, default: null },
    // Pathao: times the worker put the event back because its shipment was mid-booking
    deferrals: { type: Number, default: 0 },
  },
  { timestamps: false },
);

courierWebhookEventSchema.index({ dedupeKey: 1 }, { unique: true });
// TTL stays unscoped: the tenant plugin leaves it alone
courierWebhookEventSchema.index({ receivedAt: 1 }, { expireAfterSeconds: 30 * 86400 });
courierWebhookEventSchema.index({ result: 1, receivedAt: -1 });

courierWebhookEventSchema.plugin(tenantPlugin);

const CourierWebhookEvent = mongoose.models.CourierWebhookEvent
  || mongoose.model("CourierWebhookEvent", courierWebhookEventSchema);

module.exports = CourierWebhookEvent;
module.exports.WEBHOOK_RESULTS = WEBHOOK_RESULTS;
