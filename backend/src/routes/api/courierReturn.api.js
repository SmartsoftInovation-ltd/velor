const express = require("express");
const _ = express.Router();
// COURIER_ENABLED kill switch: every route below answers 404 while courier is off
_.use(require("../../middleware/courierEnabled.middleware").requireCourierEnabled);
const courierReturnController = require("../../controller/curierReturn.controller");
const { authGuard } = require("../../middleware/authMiddleware");
const { authorize } = require("../../middleware/checkPermission.middleware");
const { deprecated, retireGate } = require("../../middleware/legacyCourier.middleware");
const { refuseCourierV2 } = require("../../middleware/courierV2.middleware");

_.route("/create-courier-return").post(
  deprecated("/shipments/returns"),
  retireGate,
  authGuard,
  authorize("courier-return", "add"),
  // A courierV2 store receives returns through POST /shipments/:id/receive (H16) only
  refuseCourierV2,
  courierReturnController.createCourierReturn,
);

_.route("/get-all-courier-returns").get(
  deprecated("/shipments/returns"),
  retireGate,
  authGuard,
  authorize("courier-return", "view"),
  courierReturnController.getAllCourierReturns,
);

module.exports = _;
