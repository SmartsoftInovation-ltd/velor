const express = require("express");
const _ = express.Router();
const courierController = require("../../controller/courier.controller");
const { authGuard } = require("../../middleware/authMiddleware");
const { authorize } = require("../../middleware/checkPermission.middleware");
const courierSettingsController = require("../../controller/courierSettings.controller");
const { courierTestLimiter } = require("../../middleware/rateLimit.middleware");
const validate = require("../../middleware/validate");
const { logsQuerySchema } = require("../../validation/courierLogs.validation");
const { requireCourierV2 } = require("../../middleware/courierV2.middleware");
const { deprecated, retireGate } = require("../../middleware/legacyCourier.middleware");
const {
  proxySteadfastCreate, proxySteadfastBulk, proxyPathaoCreate, proxyPathaoBulk, proxyPathaoLocations, proxyPathaoShortInfo,
} = require("../../middleware/courierLegacyProxy.middleware");

// Pathao Routes. Deprecated: every answer names its successor (Deprecation + Link, even a 401).
// A courierV2 store books and reads through ShipmentService; the lookups answer from the new
// location handler for every store. COURIER_LEGACY_PROXY=false reaches the legacy handlers.
_.route("/pathao-create-order").post(
  deprecated("/shipments"),
  authGuard,
  authorize("courier-delivery", "add"),
  proxyPathaoCreate,
  courierController.createPathaoOrder,
);
_.route("/pathao-bulk-create-orders").post(
  deprecated("/shipments/bulk"),
  authGuard,
  authorize("courier-delivery", "add"),
  proxyPathaoBulk,
  courierController.bulkPathaoOrder,
);
_.route("/order-shortinfo/:id").get(
  deprecated("/shipments/:id"),
  authGuard,
  authorize("courier-delivery", "view"),
  proxyPathaoShortInfo,
  courierController.getPathaoOrderShortInfo,
);
_.route("/cities").get(
  deprecated("/courier-locations/pathao/cities"),
  authGuard,
  authorize("courier-delivery", "view"),
  proxyPathaoLocations("city"),
  courierController.getPathaoCities,
);
_.route("/zone/:cityId").get(
  deprecated("/courier-locations/pathao/cities/:cityId/zones"),
  authGuard,
  authorize("courier-delivery", "view"),
  proxyPathaoLocations("zone", "cityId"),
  courierController.getPathaoZonesByCity,
);
_.route("/areas/:zoneId").get(
  deprecated("/courier-locations/pathao/zones/:zoneId/areas"),
  authGuard,
  authorize("courier-delivery", "view"),
  proxyPathaoLocations("area", "zoneId"),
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
