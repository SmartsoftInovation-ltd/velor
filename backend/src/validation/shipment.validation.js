// Request shapes for /shipments (backend-design section 5). Joi checks the shape only;
// Steadfast's own limits (phone format after normalisation, COD bounds per order) are
// checked by the mapper and answer 422 COURIER_VALIDATION_FAILED, not 400.
const joi = require("joi");

const objectId = joi.string().pattern(/^[0-9a-fA-F]{24}$/).messages({ "string.pattern.base": "Invalid id" });

const overridesSchema = joi.object({
  codAmount: joi.number().min(0).max(1000000),
  // A COD change always says why, and a reason alone changes nothing
  codReason: joi.string().trim().min(1).max(250)
    .when("codAmount", { is: joi.exist(), then: joi.required(), otherwise: joi.forbidden() }),
  note: joi.string().allow("").max(480),
  deliveryType: joi.string().valid("home", "hub"),
  address: joi.string().trim().min(1).max(490),
  phone: joi.string().trim().max(20), // format is checked by the mapper after normalisation
}).default({});

const bookOneSchema = joi.object({ orderId: objectId.required(), overrides: overridesSchema });
const previewSchema = bookOneSchema;
const retrySchema = joi.object({ overrides: overridesSchema });
const idParamSchema = joi.object({ id: objectId.required() });
const orderIdParamSchema = joi.object({ orderId: objectId.required() });
const readyQuerySchema = joi.object({ cursor: objectId, limit: joi.number().integer().min(1).max(100).default(25) });

module.exports = { bookOneSchema, previewSchema, retrySchema, idParamSchema, orderIdParamSchema, readyQuerySchema };
