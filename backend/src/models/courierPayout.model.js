const mongoose = require("mongoose");
const { tenantPlugin } = require("../tenancy/tenantPlugin");

const { Mixed } = mongoose.Schema.Types;

const courierPayoutSchema = new mongoose.Schema(
  {
    provider: { type: String, enum: ["steadfast"], required: true },
    paymentId: { type: String, required: true },
    amount: { type: Number, default: null },
    charges: { type: Number, default: null },
    total: { type: Number, default: null },
    dueBills: { type: Number, default: null },
    paidBills: { type: Number, default: null },
    method: String,
    statusLabel: String,
    providerCreatedAt: { type: Date, default: null },
    readyAt: { type: Date, default: null },
    paidAt: { type: Date, default: null },
    parcels: [
      new mongoose.Schema(
        { consignmentId: String, invoice: String, codAmount: Number, charge: Number },
        { _id: false },
      ),
    ],
    // The status label when the detail (parcels) was last read; null = never read. A payout with no
    // parcels is read again only when its listed status moves off this.
    detailStatus: { type: String, default: null },
    matchedShipments: { type: Number, default: 0 },
    raw: Mixed,
    syncedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

courierPayoutSchema.index({ provider: 1, paymentId: 1 }, { unique: true });
courierPayoutSchema.index({ providerCreatedAt: -1 });

courierPayoutSchema.plugin(tenantPlugin);

module.exports = mongoose.models.CourierPayout || mongoose.model("CourierPayout", courierPayoutSchema);
