const express = require("express");
const _ = express.Router();
const shipmentController = require("../../controller/shipment.controller");
const { authGuard } = require("../../middleware/authMiddleware");
const { authorize } = require("../../middleware/checkPermission.middleware");
const validate = require("../../middleware/validate");
const { requireCourierV2 } = require("../../middleware/courierV2.middleware");
const {
  bookOneSchema, previewSchema, retrySchema, idParamSchema, orderIdParamSchema, readyQuerySchema,
} = require("../../validation/shipment.validation");

// Chain (Global Constraints): authGuard, authorize, validate, requireCourierV2, controller.
// The rollout gate is last, so a flag-off store still gets 401/403/400 before its 404.
// Static paths come before /:id.

_.route("/ready").get(
  authGuard,
  authorize("courier-delivery", "view"),
  validate(readyQuerySchema, "query"),
  requireCourierV2,
  shipmentController.listReady,
);

_.route("/preview").post(
  authGuard,
  authorize("courier-delivery", "add"),
  validate(previewSchema),
  requireCourierV2,
  shipmentController.preview,
);

_.route("/").post(
  authGuard,
  authorize("courier-delivery", "add"),
  validate(bookOneSchema),
  requireCourierV2,
  shipmentController.book,
);

_.route("/by-order/:orderId").get(
  authGuard,
  authorize("order", "view"),
  validate(orderIdParamSchema, "params"),
  requireCourierV2,
  shipmentController.listByOrder,
);

_.route("/:id").get(
  authGuard,
  authorize("courier-delivery", "view"),
  validate(idParamSchema, "params"),
  requireCourierV2,
  shipmentController.getOne,
);

_.route("/:id/events").get(
  authGuard,
  authorize("courier-delivery", "view"),
  validate(idParamSchema, "params"),
  requireCourierV2,
  shipmentController.listEvents,
);

_.route("/:id/retry").post(
  authGuard,
  authorize("courier-delivery", "add"),
  validate(idParamSchema, "params"),
  validate(retrySchema),
  requireCourierV2,
  shipmentController.retry,
);

module.exports = _;
