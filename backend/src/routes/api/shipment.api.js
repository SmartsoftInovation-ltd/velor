const express = require("express");
const _ = express.Router();
const shipmentController = require("../../controller/shipment.controller");
const { authGuard } = require("../../middleware/authMiddleware");
const { authorize } = require("../../middleware/checkPermission.middleware");
const validate = require("../../middleware/validate");
const { requireCourierV2 } = require("../../middleware/courierV2.middleware");
const {
  bookOneSchema, previewSchema, quoteSchema, retrySchema, resolveSchema, idParamSchema, providerParamSchema, orderIdParamSchema, readyQuerySchema,
  bulkSchema, batchIdParamSchema, listQuerySchema, countsQuerySchema, attentionQuerySchema,
  cancelRequestSchema, returnSchema, returnsQuerySchema, receiveSchema, overviewQuerySchema, healthQuerySchema,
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

// PH1: the courier's delivery charge for one booking, cached per store for an hour (before /:id)
_.route("/quote").post(
  authGuard,
  authorize("courier-delivery", "add"),
  validate(quoteSchema),
  requireCourierV2,
  shipmentController.quote,
);

// H8: tab counts (before /:id)
_.route("/counts").get(
  authGuard,
  authorize("courier-delivery", "view"),
  validate(countsQuerySchema, "query"),
  requireCourierV2,
  shipmentController.counts,
);

// H18: Needs Attention (before /:id)
_.route("/attention").get(
  authGuard,
  authorize("courier-delivery", "edit"),
  validate(attentionQuerySchema, "query"),
  requireCourierV2,
  shipmentController.attention,
);

// H19: the overview analytics (before /:id)
_.route("/overview").get(
  authGuard,
  authorize("courier-delivery", "view"),
  requireCourierV2,
  validate(overviewQuerySchema, "query"),
  shipmentController.overview,
);

// The health banner for booking staff, who lack courier-merchant:view (before /:id)
_.route("/health").get(
  authGuard,
  authorize("courier-delivery", "view"),
  validate(healthQuerySchema, "query"),
  requireCourierV2,
  shipmentController.health,
);

// The couriers this store can book with, for the Book modal (before /:id)
_.route("/couriers").get(
  authGuard,
  authorize("courier-delivery", "view"),
  requireCourierV2,
  shipmentController.couriers,
);

// A courier's pickup stores for booking staff, who lack courier-merchant:view (before /:id)
_.route("/couriers/:provider/stores").get(
  authGuard,
  authorize("courier-delivery", "add"),
  validate(providerParamSchema, "params"),
  requireCourierV2,
  shipmentController.courierStores,
);

// H17: the returns list (before /:id)
_.route("/returns").get(
  authGuard,
  authorize("courier-return", "view"),
  validate(returnsQuerySchema, "query"),
  requireCourierV2,
  shipmentController.returns,
);

// H7: the shipments list
_.route("/").get(
  authGuard,
  authorize("courier-delivery", "view"),
  validate(listQuerySchema, "query"),
  requireCourierV2,
  shipmentController.list,
);

_.route("/").post(
  authGuard,
  authorize("courier-delivery", "add"),
  validate(bookOneSchema),
  requireCourierV2,
  shipmentController.book,
);

// H4: start a bulk booking (202 at once; the worker books the chunks)
_.route("/bulk").post(
  authGuard,
  authorize("courier-delivery", "add"),
  validate(bulkSchema),
  requireCourierV2,
  shipmentController.startBulk,
);

// H5: a batch's progress, with the per-item failures
_.route("/batches/:batchId").get(
  authGuard,
  authorize("courier-delivery", "view"),
  validate(batchIdParamSchema, "params"),
  requireCourierV2,
  shipmentController.getBatch,
);

// H6: re-queue only the failed items of a finished batch
_.route("/batches/:batchId/retry-failed").post(
  authGuard,
  authorize("courier-delivery", "add"),
  validate(batchIdParamSchema, "params"),
  requireCourierV2,
  shipmentController.retryFailed,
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

// H12: pull the status and tracking now, at most once a minute per shipment
_.route("/:id/refresh").post(
  authGuard,
  authorize("courier-delivery", "edit"),
  validate(idParamSchema, "params"),
  requireCourierV2,
  shipmentController.refresh,
);

// Needs Attention "Check again": a forced reconcile of a booking still waiting on Steadfast
_.route("/:id/check").post(
  authGuard,
  authorize("courier-delivery", "edit"),
  validate(idParamSchema, "params"),
  requireCourierV2,
  shipmentController.check,
);

_.route("/:id/retry").post(
  authGuard,
  authorize("courier-delivery", "add"),
  validate(idParamSchema, "params"),
  validate(retrySchema),
  requireCourierV2,
  shipmentController.retry,
);

// PH2: staff resolve a booking the courier did not confirm (found it / book again)
_.route("/:id/resolve").post(
  authGuard,
  authorize("courier-delivery", "add"),
  validate(idParamSchema, "params"),
  validate(resolveSchema),
  requireCourierV2,
  shipmentController.resolve,
);

// H14: record a cancel request (local only: Steadfast has no cancel API)
_.route("/:id/cancel-request").post(
  authGuard,
  authorize("courier-delivery", "edit"),
  validate(idParamSchema, "params"),
  validate(cancelRequestSchema),
  requireCourierV2,
  shipmentController.cancelRequest,
);

// H15: ask Steadfast to bring an undelivered parcel back
_.route("/:id/return-request").post(
  authGuard,
  authorize("courier-return", "add"),
  validate(idParamSchema, "params"),
  validate(returnSchema),
  requireCourierV2,
  shipmentController.recall,
);

// H16: staff confirm the returned items; stock goes back in one transaction
_.route("/:id/receive").post(
  authGuard,
  authorize("courier-return", "edit"),
  validate(idParamSchema, "params"),
  validate(receiveSchema),
  requireCourierV2,
  shipmentController.receive,
);

module.exports = _;
