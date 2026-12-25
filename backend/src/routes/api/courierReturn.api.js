const express = require("express");
const _ = express.Router();
const courierReturnController = require("../../controller/curierReturn.controller");
const { authGuard } = require("../../middleware/authMiddleware");
const { authorize } = require("../../middleware/checkPermission.middleware");
const { refuseCourierV2 } = require("../../middleware/courierV2.middleware");

_.route("/create-courier-return").post(
  authGuard,
  authorize("courier-return", "add"),
  // A courierV2 store receives returns through POST /shipments/:id/receive (H16) only
  refuseCourierV2,
  courierReturnController.createCourierReturn,
);

_.route("/get-all-courier-returns").get(
  authGuard,
  authorize("courier-return", "view"),
  courierReturnController.getAllCourierReturns,
);

module.exports = _;
