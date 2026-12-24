// Request shapes for /shipments (backend-design section 5). Joi checks the shape only;
// Steadfast's own limits (phone format after normalisation, COD bounds per order) are
// checked by the mapper and answer 422 COURIER_VALIDATION_FAILED, not 400.
const joi = require("joi");
const { BOOKABLE_ORDER_STATUSES } = require("../service/couriers/bookingInput");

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
// shipmentId: preview the retry of that failed shipment (same invoice, same inputs as H13)
const previewSchema = bookOneSchema.keys({ shipmentId: objectId });
const retrySchema = joi.object({ overrides: overridesSchema });
const idParamSchema = joi.object({ id: objectId.required() });
const orderIdParamSchema = joi.object({ orderId: objectId.required() });
// H4: up to 500 orders per batch (CourierBatch MAX_ORDERS, ADR-014)
const bulkSchema = joi.object({ orderIds: joi.array().items(objectId).min(1).max(500).unique().required() });
const batchIdParamSchema = joi.object({ batchId: objectId.required() });
const readyQuerySchema = joi.object({
  cursor: objectId,
  limit: joi.number().integer().min(1).max(100).default(25),
  q: joi.string().trim().max(100).allow(""),
  from: joi.date().iso(),
  to: joi.date().iso(),
  status: joi.string().valid(...BOOKABLE_ORDER_STATUSES),
  payment: joi.string().valid("cod", "paid"),
  sort: joi.string().valid("newest", "oldest").default("newest"),
});

// The legacy /courier/steadfast-* bodies, checked inside the proxy (courierV2 stores only).
// merchantId is accepted and ignored: the store's own Courier Settings are used.
const legacyCreateSchema = joi.object({ orderId: objectId.required(), merchantId: joi.any() });
const legacyBulkSchema = joi.object({
  orderIds: joi.array().items(objectId).min(1).max(100).unique().required(),
  merchantId: joi.any(),
});

module.exports = {
  bookOneSchema, previewSchema, retrySchema, idParamSchema, orderIdParamSchema, readyQuerySchema,
  bulkSchema, batchIdParamSchema, legacyCreateSchema, legacyBulkSchema,
};
