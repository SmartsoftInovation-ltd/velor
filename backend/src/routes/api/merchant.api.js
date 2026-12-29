const express = require("express");
const _ = express.Router();
// COURIER_ENABLED kill switch: every route below answers 404 while courier is off
_.use(require("../../middleware/courierEnabled.middleware").requireCourierEnabled);
const merchantController = require("../../controller/marchant.controller");
const { authGuard } = require("../../middleware/authMiddleware");
const { authorize } = require("../../middleware/checkPermission.middleware");
const { deprecated, retireGate } = require("../../middleware/legacyCourier.middleware");

// All five routes are replaced by the store's own Courier Settings
const retiring = [deprecated("/courier/settings/steadfast"), retireGate];

_.route("/create-merchant").post(
  ...retiring,
  authGuard,
  authorize("courier-merchant", "add"),
  merchantController.createMerchant,
);
_.route("/get-all-merchants").get(
  ...retiring,
  authGuard,
  authorize("courier-merchant", "view"),
  merchantController.getAllMerchants,
);
_.route("/get-merchant/:id").get(
  ...retiring,
  authGuard,
  authorize("courier-merchant", "view"),
  merchantController.getMerchantById,
);
_.route("/update-merchant/:id").put(
  ...retiring,
  authGuard,
  authorize("courier-merchant", "edit"),
  merchantController.updateMerchantById,
);
_.route("/delete-merchant/:id").delete(
  ...retiring,
  authGuard,
  authorize("courier-merchant", "delete"),
  merchantController.deleteMerchantById,
);

module.exports = _;
