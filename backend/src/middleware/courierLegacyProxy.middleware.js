// Legacy POST /courier/steadfast-create-order and /courier/steadfast-bulk-create-orders
// (FR-MG-2, internal-api-contracts "Legacy"). For a courierV2 store they book through
// ShipmentService, the path that never writes orderStatus (BUG-073). Every other store,
// and every store while COURIER_LEGACY_PROXY is "false" (the rollback switch), falls
// through to the legacy SteadFastCourier handler untouched: no header, no Joi, no change.
const { asynchandeler } = require("../lib/asyncHandeler");
const { customError } = require("../lib/CustomError");
const { apiResponse } = require("../utils/apiResponse");
const { statusCodes } = require("../constant/constant");
const validate = require("./validate");
const settings = require("../settings/settings.service");
const { getTenantId } = require("../tenancy/context");
const shipmentService = require("../service/couriers/shipment.service");
const shipmentController = require("../controller/shipment.controller");
const { legacyCreateSchema, legacyBulkSchema } = require("../validation/shipment.validation");

// These are Steadfast's own legacy routes
const LEGACY_PROVIDER = "steadfast";

// Read per request, so the switch works without a restart
const legacyProxyEnabled = () => process.env.COURIER_LEGACY_PROXY !== "false";

// The rollout flag is read here, not through requireCourierV2: that one answers 404,
// and a store without the flag must keep its legacy route.
const proxyActive = async () =>
  legacyProxyEnabled() && (await settings.getSettings(getTenantId())).steadfast?.courierV2 === true;

// The same Joi middleware the routes use, run only once the proxy is active
const checkBody = (schema, req, res) =>
  new Promise((resolve, reject) => {
    validate(schema)(req, res, (err) => (err ? reject(err) : resolve()));
  });

const proxySteadfastCreate = asynchandeler(async (req, res, next) => {
  if (!(await proxyActive())) return next();
  await checkBody(legacyCreateSchema, req, res);
  // merchantId is ignored: the store's own Courier Settings are used. A Steadfast route books
  // Steadfast only, never the store's other courier
  req.body = { orderId: req.body.orderId, provider: LEGACY_PROVIDER, overrides: {} };
  // Same answer, audit and errors as H3 (POST /shipments)
  return shipmentController.book(req, res, next);
});

const proxySteadfastBulk = asynchandeler(async (req, res, next) => {
  if (!(await proxyActive())) return next();
  await checkBody(legacyBulkSchema, req, res);
  const actor = { id: req.user._id, name: req.user.name };
  const results = [];
  // Sequential: one lock and one Steadfast call at a time
  for (const orderId of req.body.orderIds) {
    try {
      // bookOne enqueues the reconcile itself on an unknown outcome
      const { shipment } = await shipmentService.bookOne(orderId, { provider: LEGACY_PROVIDER, overrides: {}, actor });
      shipmentController.auditBooking(req, shipment);
      results.push({ orderId, invoice: shipment.invoice, trackingId: shipment.trackingCode ?? null, status: shipment.status });
    } catch (err) {
      if (!(err instanceof customError)) throw err; // a bug is a 500, not a row
      results.push({ orderId, error: err.message, code: err.code ?? null });
    }
  }
  return apiResponse.sendSuccess(res, statusCodes.CREATED, "Steadfast bulk orders created", results);
});

module.exports = { legacyProxyEnabled, proxySteadfastCreate, proxySteadfastBulk };
