// Request shapes for /shipments (backend-design section 5). Joi checks the shape only;
// Steadfast's own limits (phone format after normalisation, COD bounds per order) are
// checked by the mapper and answer 422 COURIER_VALIDATION_FAILED, not 400.
const joi = require("joi");
const { BOOKABLE_ORDER_STATUSES } = require("../service/couriers/bookingInput");
const { SHIPMENT_STATUSES } = require("../service/couriers/providers/CourierProvider");
const { ATTENTION_REASONS } = require("../service/couriers/attentionReasons");

const objectId = joi.string().pattern(/^[0-9a-fA-F]{24}$/).messages({ "string.pattern.base": "Invalid id" });
// A courier name as the provider registry spells it ("steadfast", "pathao")
const providerName = joi.string().pattern(/^[a-z]{2,20}$/).messages({ "string.pattern.base": "Invalid courier" });
const posInt = joi.number().integer().min(1);
const placeName = joi.string().max(100).allow(null);
// Pathao destination (city required; zone and area may be left for Pathao to detect)
const destinationSchema = joi.object({
  cityId: posInt.required(),
  zoneId: posInt.allow(null),
  areaId: posInt.allow(null),
  cityName: placeName,
  zoneName: placeName,
  areaName: placeName,
  source: joi.string().valid("staff", "history", "auto"),
});

const overridesSchema = joi.object({
  codAmount: joi.number().min(0).max(1000000),
  // A COD change always says why, and a reason alone changes nothing
  codReason: joi.string().trim().min(1).max(250)
    .when("codAmount", { is: joi.exist(), then: joi.required(), otherwise: joi.forbidden() }),
  note: joi.string().allow("").max(480),
  deliveryType: joi.string().valid("home", "hub"),
  address: joi.string().trim().min(1).max(490),
  phone: joi.string().trim().max(20), // format is checked by the mapper after normalisation
  // Pathao only (a courier ignores what its mapper does not read). Pathao's 10 kg limit is the
  // mapper's, with its own message; Joi only refuses what is not a weight at all.
  storeId: joi.string().pattern(/^\d{1,12}$/),
  weightKg: joi.number().min(0).max(100),
  itemType: joi.string().valid("parcel", "document"),
  deliverySpeed: joi.string().valid("normal", "on_demand"),
  itemQuantity: joi.number().integer().min(1).max(1000),
  destination: destinationSchema.allow(null),
}).default({});

// provider: the courier to book with (D2); without it the store's default
const bookOneSchema = joi.object({ orderId: objectId.required(), provider: providerName, overrides: overridesSchema });
// shipmentId: preview the retry of that failed shipment (same invoice, same inputs as H13)
const previewSchema = bookOneSchema.keys({ shipmentId: objectId });
const retrySchema = joi.object({ overrides: overridesSchema });
// PH2: "found it" carries the consignment id staff found in the courier's portal; "book again" none
const resolveSchema = joi.object({
  found: joi.boolean().required(),
  consignmentId: joi.string().trim().pattern(/^[\w-]{4,40}$/)
    .when("found", { is: true, then: joi.required(), otherwise: joi.forbidden() })
    .messages({ "string.pattern.base": "Consignment id must be 4 to 40 letters, digits, underscores or dashes" }),
});
// H14 (local note) and H15 (Steadfast's own limit is 500 characters)
const cancelRequestSchema = joi.object({ reason: joi.string().trim().max(250).allow("").default("") });
const returnSchema = joi.object({ reason: joi.string().trim().max(500).allow("").default("") });
// H17 and H16
const returnsQuerySchema = joi.object({
  tab: joi.string().valid("recalls", "coming-back", "to-receive", "received").default("to-receive"),
  // One courier's returns only; every courier's when left out
  provider: joi.string().valid("steadfast", "pathao"),
  from: joi.date().iso(),
  to: joi.date().iso(),
  cursor: objectId,
  limit: joi.number().integer().min(1).max(100).default(25),
});
const receiveLine = joi.object({
  productId: objectId.required(),
  variantId: objectId.allow(null),
  quantity: joi.number().integer().min(0).max(100000).required(),
});
// nothingBack (N7): the parcel came back with nothing usable, or its order is gone. Then the lines
// may be empty but must all be 0, and the note must say what happened (F3).
const receiveSchema = joi.object({
  nothingBack: joi.boolean().default(false),
  lines: joi.when("nothingBack", {
    is: true,
    then: joi.array().max(100).items(receiveLine),
    otherwise: joi.array().min(1).max(100).items(receiveLine),
  }).required(),
  note: joi.string().trim().max(500).allow(""),
}).custom((value, helpers) => {
  if (!value.nothingBack) return value;
  if (value.lines.some((l) => l.quantity !== 0)) return helpers.message({ custom: "Leave the quantities at 0 when nothing came back." });
  if ((value.note ?? "").length < 5) return helpers.message({ custom: "Say what happened to the parcel (at least 5 characters)." });
  return value;
});
const idParamSchema = joi.object({ id: objectId.required() });
const providerParamSchema = joi.object({ provider: providerName.required() });
const orderIdParamSchema = joi.object({ orderId: objectId.required() });
// PH1: a charge quote. Joi checks the shape; a missing store, city or zone is the provider's
// 422 COURIER_VALIDATION_FAILED (with its field keys), so the dashboard shows it under the field.
const quoteSchema = joi.object({
  provider: providerName.required(),
  storeId: joi.string().pattern(/^\d{1,12}$/),
  itemType: joi.string().valid("parcel", "document"),
  deliverySpeed: joi.string().valid("normal", "on_demand"),
  weightKg: joi.number().min(0).max(10),
  cityId: posInt,
  zoneId: posInt,
  codAmount: joi.number().min(0).max(1000000).default(0),
});
// H4: up to 500 orders per batch (CourierBatch MAX_ORDERS, ADR-014)
// provider: the courier for the whole batch (D2); options: store-wide choices for every order of
// a courier with pickup stores (Pathao), the same rules as the Book modal's overrides
const bulkOptionsSchema = joi.object({
  storeId: joi.string().pattern(/^\d{1,12}$/),
  // The single booking's rule (review L4): up to 10 kg; under 0.5 kg the mapper raises it to 0.5
  weightKg: joi.number().min(0).max(10),
  itemType: joi.string().valid("parcel", "document"),
  deliverySpeed: joi.string().valid("normal", "on_demand"),
});
const bulkSchema = joi.object({
  orderIds: joi.array().items(objectId).min(1).max(500).unique().required(),
  provider: providerName,
  options: bulkOptionsSchema,
});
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
  provider: providerName,
});

// H7 status filter: a comma list of our own shipment statuses, handed on as an array
// plus the two return buckets "returning" and "returned" (they filter on the return fields)
const RETURN_BUCKETS = ["returning", "returned"];
const statusList = joi.string().max(200).custom((v, h) => {
  const parts = v.split(",").map((s) => s.trim()).filter(Boolean);
  return parts.length && parts.every((s) => SHIPMENT_STATUSES.includes(s) || RETURN_BUCKETS.includes(s)) ? parts : h.error("any.invalid");
});
const listQuerySchema = joi.object({
  status: statusList,
  q: joi.string().trim().max(100).allow(""),
  from: joi.date().iso(),
  to: joi.date().iso(),
  batch: objectId,
  cursor: objectId,
  limit: joi.number().integer().min(1).max(100).default(25),
});
const countsQuerySchema = joi.object({ from: joi.date().iso(), to: joi.date().iso(), batch: objectId });
// H19: both ends are required and the range is at most 366 days
const MAX_OVERVIEW_MS = 366 * 24 * 3600000;
const overviewQuerySchema = joi.object({ from: joi.date().iso().required(), to: joi.date().iso().required() })
  .custom((v, h) => {
    const span = v.to.getTime() - v.from.getTime();
    if (span < 0) return h.error("any.invalid", { reason: "to must not be before from" });
    return span > MAX_OVERVIEW_MS ? h.error("any.invalid", { reason: "The range can be at most 366 days" }) : v;
  })
  .messages({ "any.invalid": "Invalid date range" });
// The health banner: one courier's health; Steadfast when left out (an unknown courier is 422)
const healthQuerySchema = joi.object({ provider: providerName.default("steadfast") });
const attentionQuerySchema = joi.object({
  reason: joi.string().valid(...ATTENTION_REASONS),
  cursor: objectId,
  limit: joi.number().integer().min(1).max(100).default(25),
});

// The legacy /courier/steadfast-* bodies, checked inside the proxy (courierV2 stores only).
// merchantId is accepted and ignored: the store's own Courier Settings are used.
const legacyCreateSchema = joi.object({ orderId: objectId.required(), merchantId: joi.any() });
const legacyBulkSchema = joi.object({
  orderIds: joi.array().items(objectId).min(1).max(100).unique().required(),
  merchantId: joi.any(),
});

module.exports = {
  bookOneSchema, previewSchema, quoteSchema, retrySchema, resolveSchema, idParamSchema, providerParamSchema, providerName, orderIdParamSchema, readyQuerySchema,
  bulkSchema, batchIdParamSchema, legacyCreateSchema, legacyBulkSchema, listQuerySchema, countsQuerySchema,
  overviewQuerySchema, attentionQuerySchema, healthQuerySchema, cancelRequestSchema, returnSchema, returnsQuerySchema, receiveSchema,
};
