const { asynchandeler } = require("../lib/asyncHandeler");
const { customError } = require("../lib/CustomError");
const { statusCodes } = require("../constant/constant");
const settings = require("../settings/settings.service");
const { getTenantId } = require("../tenancy/context");

// Hides /shipments from stores without the rollout flag (ADR-009). 404, not 403: the
// feature does not exist for them. It runs last in the chain (after authGuard, authorize
// and validate), so a 401, 403 or 400 can still come before this 404.
const requireCourierV2 = asynchandeler(async (req, res, next) => {
  const values = (await settings.getSettings(getTenantId())).steadfast;
  if (values?.courierV2 !== true) throw new customError("Not found", statusCodes.NOT_FOUND);
  next();
});

module.exports = { requireCourierV2 };
