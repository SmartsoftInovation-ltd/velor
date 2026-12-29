const express = require("express");
const _ = express.Router();
const { customError } = require("../../lib/CustomError");
const { statusCodes } = require("../../constant/constant");

// The nine routes the Steadfast rework removed. They answer 410 for one release so an old
// dashboard tab gets a clear message instead of a 404. No auth: nothing runs behind them.
const GONE_MESSAGE = "This screen was replaced by Steadfast shipping. Use Courier → Ready to ship.";
const gone = (req, res, next) => next(new customError(GONE_MESSAGE, statusCodes.GONE, "LEGACY_RETIRED"));

_.post("/courier/steadfast-create-order", gone);
_.post("/courier/steadfast-bulk-create-orders", gone);
_.post("/merchant/create-merchant", gone);
_.get("/merchant/get-all-merchants", gone);
_.get("/merchant/get-merchant/:id", gone);
_.put("/merchant/update-merchant/:id", gone);
_.delete("/merchant/delete-merchant/:id", gone);
_.post("/courier-return/create-courier-return", gone);
_.get("/courier-return/get-all-courier-returns", gone);

module.exports = _;
