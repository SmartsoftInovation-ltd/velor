const express = require("express");
const _ = express.Router();
// COURIER_ENABLED kill switch: every route below answers 404 while courier is off
_.use(require("../../middleware/courierEnabled.middleware").requireCourierEnabled);
const courierController = require("../../controller/courier.controller");
const { authGuard } = require("../../middleware/authMiddleware");
const { authorize } = require("../../middleware/checkPermission.middleware");
const courierSettingsController = require("../../controller/courierSettings.controller");
const { courierTestLimiter } = require("../../middleware/rateLimit.middleware");
const validate = require("../../middleware/validate");
const { logsQuerySchema } = require("../../validation/courierLogs.validation");
const { requireCourierV2 } = require("../../middleware/courierV2.middleware");
const { deprecated, retireGate } = require("../../middleware/legacyCourier.middleware");
const { proxySteadfastCreate, proxySteadfastBulk } = require("../../middleware/courierLegacyProxy.middleware");

// Pathao Routes
_.route("/pathao-create-order").post(
  authGuard,
  authorize("courier-delivery", "add"),
  courierController.createPathaoOrder,
);
_.route("/pathao-bulk-create-orders").post(
  authGuard,
  authorize("courier-delivery", "add"),
  courierController.bulkPathaoOrder,
);
_.route("/order-shortinfo/:id").get(
  authGuard,
  authorize("courier-delivery", "view"),
  courierController.getPathaoOrderShortInfo,
);
_.route("/cities").get(
  authGuard,
  authorize("courier-delivery", "view"),
  courierController.getPathaoCities,
);
_.route("/zone/:cityId").get(
  authGuard,
  authorize("courier-delivery", "view"),
  courierController.getPathaoZonesByCity,
);
_.route("/areas/:zoneId").get(
  authGuard,
  authorize("courier-delivery", "view"),
  courierController.getPathaoAreasByZone,
);

// steadfast Routes. Deprecated: a courierV2 store books through ShipmentService (the
// proxy answers, Joi-checked, with a Deprecation header); other stores, or any store with
// COURIER_LEGACY_PROXY=false, reach the legacy handler unchanged.
_.route("/steadfast-create-order").post(
  deprecated("/shipments"),
  retireGate,
  authGuard,
  authorize("courier-delivery", "add"),
  proxySteadfastCreate,
  courierController.createSteadFastOrder,
);
_.route("/steadfast-bulk-create-orders").post(
  deprecated("/shipments/bulk"),
  retireGate,
  authGuard,
  authorize("courier-delivery", "add"),
  proxySteadfastBulk,
  courierController.bulkSteadFastOrder,
);

// The store's own courier account (Courier Settings)
_.route("/settings/:courier")
  .get(authGuard, authorize("courier-merchant", "view"), courierSettingsController.getCourierSettings)
  .patch(authGuard, authorize("courier-merchant", "edit"), courierSettingsController.saveCourierSettings);
_.route("/settings/:courier/test").post(
  authGuard,
  authorize("courier-merchant", "edit"),
  courierTestLimiter,
  courierSettingsController.testCourierSettings,
);
// The pickup stores of the seller's courier account (store picker)
_.route("/settings/:courier/stores").get(
  authGuard,
  authorize("courier-merchant", "view"),
  courierSettingsController.listCourierStores,
);
// Makes a new webhook token and shows it once (the old one stays valid for 48 h)
_.route("/settings/:courier/webhook-token").post(
  authGuard,
  authorize("courier-merchant", "edit"),
  requireCourierV2,
  courierSettingsController.rotateWebhookToken,
);

// S5: redacted API calls and webhook deliveries
_.route("/settings/:courier/logs").get(
  authGuard,
  authorize("courier-merchant", "view"),
  validate(logsQuerySchema, "query"),
  requireCourierV2,
  courierSettingsController.listLogs,
);

module.exports = _;
