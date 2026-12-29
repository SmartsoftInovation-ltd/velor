const express = require("express");
const paymentController = require("../../controller/payment.controller");
const courierController = require("../../controller/courier.controller");
const courierHookController = require("../../controller/courierHook.controller");
const { steadfastHookLimiter } = require("../../middleware/rateLimit.middleware");
const { resolveWebhookTenant, resolveSteadfastWebhookTenant } = require("../../middleware/webhookTenant.middleware");
const { requireCourierEnabled } = require("../../middleware/courierEnabled.middleware");

// Provider callbacks, one URL set per tenant: /api/v1/hooks/<provider>/:webhookKey
const _ = express.Router();

_.post("/sslcommerz/:webhookKey/success", resolveWebhookTenant, paymentController.successPayment);
_.post("/sslcommerz/:webhookKey/fail", resolveWebhookTenant, paymentController.failPayment);
_.post("/sslcommerz/:webhookKey/cancel", resolveWebhookTenant, paymentController.cancelPayment);
_.post("/sslcommerz/:webhookKey/ipn", resolveWebhookTenant, paymentController.ipnPayment);
_.post("/pathao/:webhookKey", requireCourierEnabled, resolveWebhookTenant, courierController.handlePathaoHook);
// Keys that match no live store are limited per IP after the lookup; known stores keep their own limits
_.post("/steadfast/:webhookKey", requireCourierEnabled, resolveSteadfastWebhookTenant, steadfastHookLimiter, courierHookController.handleSteadfast);

module.exports = _;
