const express = require("express");
const paymentController = require("../../controller/payment.controller");
const courierHookController = require("../../controller/courierHook.controller");
const { steadfastHookLimiter, pathaoHookLimiter } = require("../../middleware/rateLimit.middleware");
const { resolveWebhookTenant, resolveSteadfastWebhookTenant } = require("../../middleware/webhookTenant.middleware");

// Provider callbacks, one URL set per tenant: /api/v1/hooks/<provider>/:webhookKey
const _ = express.Router();

_.post("/sslcommerz/:webhookKey/success", resolveWebhookTenant, paymentController.successPayment);
_.post("/sslcommerz/:webhookKey/fail", resolveWebhookTenant, paymentController.failPayment);
_.post("/sslcommerz/:webhookKey/cancel", resolveWebhookTenant, paymentController.cancelPayment);
_.post("/sslcommerz/:webhookKey/ipn", resolveWebhookTenant, paymentController.ipnPayment);
// The legacy body stays behind flag pathaoWebhookV2 (handlePathao falls back to it). Pathao calls
// from shared IPs, so unknown keys are charged per IP and known stores get their own ceiling.
_.post("/pathao/:webhookKey", resolveSteadfastWebhookTenant, pathaoHookLimiter, courierHookController.handlePathao);
// Keys that match no live store are limited per IP after the lookup; known stores keep their own limits
_.post("/steadfast/:webhookKey", resolveSteadfastWebhookTenant, steadfastHookLimiter, courierHookController.handleSteadfast);

module.exports = _;
