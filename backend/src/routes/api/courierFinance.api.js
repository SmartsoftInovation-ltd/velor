const express = require("express");
const _ = express.Router();
// COURIER_ENABLED kill switch: every route below answers 404 while courier is off
_.use(require("../../middleware/courierEnabled.middleware").requireCourierEnabled);
const finance = require("../../controller/courierFinance.controller");
const { authGuard } = require("../../middleware/authMiddleware");
const { authorize } = require("../../middleware/checkPermission.middleware");
const validate = require("../../middleware/validate");
const { requireCourierV2 } = require("../../middleware/courierV2.middleware");
const { payoutsQuerySchema, paymentIdParamSchema, codReportQuerySchema } = require("../../validation/courierFinance.validation");

// Chain (Global Constraints): authGuard, authorize, validate, requireCourierV2, controller.

// F1: the Steadfast balance (cached 5 minutes)
_.route("/steadfast/balance").get(
  authGuard,
  authorize("courier-delivery", "view"),
  requireCourierV2,
  finance.balance,
);

// F2: synced payouts, newest first
_.route("/steadfast/payouts").get(
  authGuard,
  authorize("courier-delivery", "view"),
  validate(payoutsQuerySchema, "query"),
  requireCourierV2,
  finance.payouts,
);

// F3: one payout and its parcels matched to our shipments
_.route("/steadfast/payouts/:paymentId").get(
  authGuard,
  authorize("courier-delivery", "view"),
  validate(paymentIdParamSchema, "params"),
  requireCourierV2,
  finance.payout,
);

// F4: COD reconciliation (JSON, or a CSV download)
_.route("/cod-report").get(
  authGuard,
  authorize("courier-delivery", "view"),
  validate(codReportQuerySchema, "query"),
  requireCourierV2,
  finance.codReport,
);

module.exports = _;
