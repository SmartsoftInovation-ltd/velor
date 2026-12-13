const mongoose = require("mongoose");
const { tenantPlugin } = require("../tenancy/tenantPlugin");

/**
 * A checkout a shopper started and left: the bag and the details typed so far,
 * saved from the storefront while they type. One per shopper (signed in) or
 * guest per store. It takes no stock and counts in no report; staff see it a
 * minute after the shopper stops typing, and can convert it to a real order.
 * Placing the order on the website removes it.
 */
const incompleteOrderSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    guestId: { type: String, default: null },
    items: [
      {
        _id: false,
        product: { type: mongoose.Schema.Types.ObjectId, ref: "Product", default: null },
        variant: { type: mongoose.Schema.Types.ObjectId, ref: "Variant", default: null },
        name: { type: String, default: "" },
        optionLabel: { type: String, default: "" },
        quantity: { type: Number, required: true, min: 1 },
        unitPrice: { type: Number, default: 0 },
        totalPrice: { type: Number, default: 0 },
      },
    ],
    shippingInfo: {
      fullName: { type: String, default: "" },
      phone: { type: String, required: true },
      email: { type: String, default: "" },
      address: { type: String, default: "" },
      city: { type: String, default: "" },
    },
    deliveryCharge: { type: mongoose.Schema.Types.ObjectId, ref: "Delivery", default: null },
    deliveryAmount: { type: Number, default: 0 },
    subtotal: { type: Number, default: 0 },
    finalAmount: { type: Number, default: 0 },
    totalQuantity: { type: Number, default: 0 },
    storefrontHost: { type: String, default: null },
  },
  { timestamps: true },
);

incompleteOrderSchema.index({ tenantId: 1, updatedAt: -1 });
incompleteOrderSchema.index({ tenantId: 1, user: 1 });
incompleteOrderSchema.index({ tenantId: 1, guestId: 1 });

incompleteOrderSchema.plugin(tenantPlugin);
module.exports = mongoose.models.IncompleteOrder || mongoose.model("IncompleteOrder", incompleteOrderSchema);
