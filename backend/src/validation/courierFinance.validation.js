// Request shapes for /courier-finance (F2-F4). Joi checks the shape only.
const joi = require("joi");

const objectId = joi.string().pattern(/^[0-9a-fA-F]{24}$/).messages({ "string.pattern.base": "Invalid id" });

const payoutsQuerySchema = joi.object({
  status: joi.string().valid("ready", "paid"),
  from: joi.date().iso(),
  to: joi.date().iso(),
  // <millis>.<payout id>: the payout list is keyed on its Steadfast creation time
  cursor: joi.string().pattern(/^\d{1,16}\.[0-9a-fA-F]{24}$/).messages({ "string.pattern.base": "Invalid cursor" }),
  limit: joi.number().integer().min(1).max(100).default(25),
});

const paymentIdParamSchema = joi.object({
  paymentId: joi.string().trim().pattern(/^[\w.\-]{1,100}$/).required().messages({ "string.pattern.base": "Invalid payment id" }),
});

const codReportQuerySchema = joi.object({
  from: joi.date().iso(),
  to: joi.date().iso(),
  cursor: objectId,
  limit: joi.number().integer().min(1).max(100).default(25),
  format: joi.string().valid("json", "csv").default("json"),
  // One courier's parcels only; every courier's when left out
  provider: joi.string().valid("steadfast", "pathao"),
});

module.exports = { payoutsQuerySchema, paymentIdParamSchema, codReportQuerySchema };
