const mongoose = require("mongoose");
const { tenantPlugin } = require("../tenancy/tenantPlugin");

const { ObjectId } = mongoose.Schema.Types;

const EVENT_TYPES = ["booking", "status", "tracking", "error", "cancel_requested", "provider_cancel_request",
  "consignment_changed", "return_requested", "return_status", "return_progress", "return_received", "cod_override",
  "service_alert", "note"];
const EVENT_SOURCES = ["dashboard", "bulk", "webhook", "poll", "tracking", "system", "staff"];

const shipmentEventSchema = new mongoose.Schema(
  {
    shipment: { type: ObjectId, ref: "Shipment", required: true },
    order: { type: ObjectId, ref: "Order", required: true },
    type: { type: String, enum: EVENT_TYPES, required: true },
    source: { type: String, enum: EVENT_SOURCES, required: true },
    status: { type: String, default: null },
    providerStatus: { type: String, default: null },
    text: { type: String, maxlength: 500, default: null },
    occurredAt: { type: Date, required: true, default: Date.now },
    externalId: { type: String, default: null },
    // The same (shipment, dedupeKey) is written once, so a replayed webhook or poll adds no duplicate
    dedupeKey: { type: String, required: true },
    actor: {
      type: new mongoose.Schema({ userId: { type: ObjectId, ref: "User" }, name: String }, { _id: false }),
      default: null,
    },
  },
  { timestamps: true },
);

shipmentEventSchema.index({ shipment: 1, dedupeKey: 1 }, { unique: true });
shipmentEventSchema.index({ shipment: 1, occurredAt: 1 });
shipmentEventSchema.index({ order: 1, occurredAt: 1 });

shipmentEventSchema.plugin(tenantPlugin);

const ShipmentEvent = mongoose.models.ShipmentEvent || mongoose.model("ShipmentEvent", shipmentEventSchema);

module.exports = ShipmentEvent;
module.exports.EVENT_TYPES = EVENT_TYPES;
module.exports.EVENT_SOURCES = EVENT_SOURCES;
