// P1 / P2: a platform operator reads one store's Steadfast health and integration logs. These
// routes are cross-tenant by design, so they sit behind platformGuard (router level) and every
// read runs inside the named tenant. Operators always get the masked webhook body.
const { asynchandeler } = require("../../lib/asyncHandeler");
const { apiResponse } = require("../../utils/apiResponse");
const { customError } = require("../../lib/CustomError");
const { statusCodes } = require("../../constant/constant");
const { runForTenant } = require("../../tenancy/context");
const Tenant = require("../../models/platform/tenant.model");
const Shipment = require("../../models/shipment.model");
const CourierWebhookEvent = require("../../models/courierWebhookEvent.model");
const settings = require("../../settings/settings.service");
const integrationState = require("../../service/couriers/courierIntegrationState.service");
const { createPauseStore } = require("../../service/couriers/courierPauseStore");
const { attentionMatch } = require("../../service/couriers/shipmentQuery.service");
const { listLogs } = require("../../service/couriers/courierLogs.service");

const PROVIDER = "steadfast";
const DAY_MS = 24 * 3600 * 1000;
const OBJECT_ID = /^[0-9a-fA-F]{24}$/;

// The tenant must exist; the id is checked before any query
const tenantOr404 = async (tenantId) => {
  if (!OBJECT_ID.test(tenantId)) throw new customError("Invalid tenantId", statusCodes.BAD_REQUEST);
  const tenant = await Tenant.findById(tenantId).select("_id").lean();
  if (!tenant) throw new customError("Tenant not found", statusCodes.NOT_FOUND);
  return tenant;
};

// @desc  P1: one store's courier health, webhook rejections, shipment counts
exports.getCourierHealth = asynchandeler(async (req, res) => {
  const tenant = await tenantOr404(req.params.tenantId);
  const now = new Date();
  const data = await runForTenant(tenant._id, async () => {
    const [state, suspension, values, rejected24h, active, attention, unknownBooking, lastPolled] = await Promise.all([
      integrationState.getState(PROVIDER),
      createPauseStore().getProviderSuspension(PROVIDER),
      settings.getSettings(String(tenant._id)).then((all) => all[PROVIDER]),
      CourierWebhookEvent.countDocuments({ result: "unauthorized", receivedAt: { $gte: new Date(now.getTime() - DAY_MS) } }),
      Shipment.countDocuments({ active: true }),
      Shipment.countDocuments(attentionMatch(now)),
      Shipment.countDocuments({ status: "unknown_booking" }),
      Shipment.findOne({ "sync.lastPolledAt": { $ne: null } }).sort({ "sync.lastPolledAt": -1 }).select("sync.lastPolledAt").lean(),
    ]);
    return {
      health: integrationState.toHealth(state, { providerSuspended: suspension?.message ?? null, now }),
      webhook: {
        lastWebhookAt: state.lastWebhookAt ? new Date(state.lastWebhookAt).toISOString() : null,
        lastSignedWebhookAt: state.lastSignedWebhookAt ? new Date(state.lastSignedWebhookAt).toISOString() : null,
        rejected24h,
      },
      counts: { active, attention, unknownBooking },
      lastPollAt: lastPolled?.sync?.lastPolledAt ?? null,
      courierV2: values?.courierV2 === true,
      enabled: values?.enabled === true,
    };
  });
  return apiResponse.sendSuccess(res, statusCodes.OK, "Courier health", data);
});

// @desc  P2: one store's integration logs, webhook bodies masked
exports.getCourierLogs = asynchandeler(async (req, res) => {
  const tenant = await tenantOr404(req.params.tenantId);
  const data = await runForTenant(tenant._id, () => listLogs(req.query, { canSeeBody: true }));
  return apiResponse.sendSuccess(res, statusCodes.OK, "Integration logs", data);
});
