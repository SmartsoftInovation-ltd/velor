const mongoose = require("mongoose");
const { tenantPlugin } = require("../tenancy/tenantPlugin");

const courierIntegrationStateSchema = new mongoose.Schema(
  {
    provider: { type: String, enum: ["steadfast", "pathao"], required: true },
    authStatus: { type: String, enum: ["unknown", "ok", "failed", "restricted"], default: "unknown" },
    lastAuthErrorAt: { type: Date, default: null },
    lastSuccessAt: { type: Date, default: null },
    lastWebhookAt: { type: Date, default: null },
    lastSignedWebhookAt: { type: Date, default: null },
    // The last webhook the worker could not process (fixed text only); cleared by the next good one
    lastWebhookError: {
      type: new mongoose.Schema({ code: String, message: String, at: Date }, { _id: false }),
      default: null,
    },
    pausedUntil: { type: Date, default: null },
    pauseReason: { type: String, enum: ["auth", "restricted", "lockout", "manual", null], default: null },
    consecutiveFailures: { type: Number, default: 0 },
    lastError: {
      type: new mongoose.Schema({ code: String, message: String, at: Date }, { _id: false }),
      default: null,
    },
    // Health alerts (FR-OP-5): one entry per code, raised and cleared by the health job
    alerts: {
      type: [new mongoose.Schema({ code: String, at: Date }, { _id: false })],
      default: [],
    },
  },
  { timestamps: true },
);

courierIntegrationStateSchema.index({ provider: 1 }, { unique: true });

courierIntegrationStateSchema.plugin(tenantPlugin);

module.exports = mongoose.models.CourierIntegrationState
  || mongoose.model("CourierIntegrationState", courierIntegrationStateSchema);
