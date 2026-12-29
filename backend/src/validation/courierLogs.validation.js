// Query shape for the integration logs (S5 for sellers, P2 for platform operators)
const joi = require("joi");

const objectId = joi.string().pattern(/^[0-9a-fA-F]{24}$/).messages({ "string.pattern.base": "Invalid id" });

const logsQuerySchema = joi.object({
  type: joi.string().valid("api", "webhook").default("api"),
  ok: joi.boolean(),
  from: joi.date().iso(),
  to: joi.date().iso(),
  shipmentId: objectId,
  cursor: objectId,
  limit: joi.number().integer().min(1).max(100).default(50),
});

module.exports = { logsQuerySchema };
