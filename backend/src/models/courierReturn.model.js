const mongoose = require("mongoose");
const { tenantPlugin } = require("../tenancy/tenantPlugin");

const courierReturnSchema = new mongoose.Schema(
  {
    orderId: { type: mongoose.Schema.Types.ObjectId, ref: "Order" },
    product: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Product",
      default: null,
    },
    variant: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Variant",
      default: null,
    },
    receivedQuantity: { type: Number, default: 0 },
    courierName: { type: String, trim: true, default: "N/A" },
    shipment: { type: mongoose.Schema.Types.ObjectId, ref: "Shipment", default: null },
    reason: {
      type: String,
      // exchange_return: the item a Pathao exchange brought back
      enum: ["cancelled_return", "return_request", "partial_delivery", "exchange_return", null],
      default: null,
    },
    receivedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    receivedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

// One stock-in line per shipment + product + variant; legacy rows (no shipment) never collide
courierReturnSchema.index(
  { shipment: 1, product: 1, variant: 1 },
  { unique: true, partialFilterExpression: { shipment: { $type: "objectId" } } },
);

// Cancel, un-cancel and delete of an order read its returns by orderId
courierReturnSchema.index({ orderId: 1 });

courierReturnSchema.plugin(tenantPlugin);
const CourierReturn =
  mongoose.models.CourierReturn ||
  mongoose.model("CourierReturn", courierReturnSchema);
module.exports = CourierReturn;
