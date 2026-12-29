const { customError } = require("../lib/CustomError");
const { statusCodes } = require("../constant/constant");
const { isCourierEnabled } = require("../config/courier.config");

// COURIER_ENABLED off: every courier surface answers 404, as requireCourierV2 does for a
// store without the rollout flag. The feature does not exist, so it runs before auth.
const requireCourierEnabled = (req, res, next) => {
  if (!isCourierEnabled()) return next(new customError("Not found", statusCodes.NOT_FOUND));
  next();
};

module.exports = { requireCourierEnabled };
