const Tenant = require("../models/platform/tenant.model");
const { customError } = require("../lib/CustomError");
const { asynchandeler } = require("../lib/asyncHandeler");
const { statusCodes } = require("../constant/constant");
const { runForTenant } = require("../tenancy/context");
const rateLimits = require("./rateLimit.middleware");

// Opens the tenant context for provider callbacks from the :webhookKey path param
const resolveWebhookTenant = asynchandeler(async (req, res, next) => {
  const tenant = await Tenant.findOne({ webhookKey: req.params.webhookKey }).select("_id status").lean();
  if (!tenant || tenant.status === "cancelled") {
    throw new customError("Not found", statusCodes.NOT_FOUND);
  }
  req.tenant = tenant;
  runForTenant(tenant._id, () => next());
});

// The Steadfast hook's lookup (final re-review N1). A key that matches no store, or a cancelled
// one, is charged to the caller IP's unknown-key budget: a 404 while it lasts, then a 429. A key
// that resolves to a live store never touches that counter, so unknown keys from Steadfast's
// shared IPs can never block valid stores' signed deliveries.
const resolveSteadfastWebhookTenant = asynchandeler(async (req, res, next) => {
  const tenant = await Tenant.findOne({ webhookKey: req.params.webhookKey }).select("_id status").lean();
  if (!tenant || tenant.status === "cancelled") {
    if (!(await rateLimits.unknownKeyBudget(rateLimits.clientIp(req)))) {
      return res.status(statusCodes.TOO_MANY_REQUESTS).json({ status: "error", message: "Too many requests" });
    }
    throw new customError("Not found", statusCodes.NOT_FOUND);
  }
  req.tenant = tenant;
  return runForTenant(tenant._id, () => next());
});

module.exports = { resolveWebhookTenant, resolveSteadfastWebhookTenant };
