// Legacy POST /courier/steadfast-create-order and /courier/steadfast-bulk-create-orders
// (FR-MG-2, internal-api-contracts "Legacy"). For a courierV2 store they book through
// ShipmentService, the path that never writes orderStatus (BUG-073). Every other store,
// and every store while COURIER_LEGACY_PROXY is "false" (the rollback switch), falls
// through to the legacy SteadFastCourier handler untouched: no header, no Joi, no change.
// The legacy Pathao routes (pathao-create-order, pathao-bulk-create-orders, order-shortinfo)
// do the same with provider "pathao"; the city / zone / area lookups answer from the new
// location handler for every store (they book nothing), in the legacy body shape.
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
const Shipment = require("../models/shipment.model");
const { getProvider } = require("../service/couriers/providers");
const { getCourierContext } = require("../integrations/config");

// These are Steadfast's own legacy routes
const LEGACY_PROVIDER = "steadfast";
// The legacy Pathao routes book and read Pathao only
const PATHAO = "pathao";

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

// One legacy create route: H3 with the route's own courier
const proxyCreate = (providerName) => asynchandeler(async (req, res, next) => {
  if (!(await proxyActive())) return next();
  await checkBody(legacyCreateSchema, req, res);
  // merchantId is ignored: the store's own Courier Settings are used. A legacy route books its
  // own courier only, never the store's other courier
  req.body = { orderId: req.body.orderId, provider: providerName, overrides: {} };
  // Same answer, audit and errors as H3 (POST /shipments)
  return shipmentController.book(req, res, next);
});

// One legacy bulk route: up to 100 orders, booked one after another through bookOne
const proxyBulk = (providerName, message) => asynchandeler(async (req, res, next) => {
  if (!(await proxyActive())) return next();
  await checkBody(legacyBulkSchema, req, res);
  const actor = { id: req.user._id, name: req.user.name };
  const results = [];
  // Sequential: one lock and one courier call at a time
  for (const orderId of req.body.orderIds) {
    try {
      // bookOne gives an unknown outcome its courier's own follow-up (never a re-send for Pathao)
      const { shipment } = await shipmentService.bookOne(orderId, { provider: providerName, overrides: {}, actor });
      shipmentController.auditBooking(req, shipment);
      results.push({ orderId, invoice: shipment.invoice, trackingId: shipment.trackingCode ?? null, status: shipment.status });
    } catch (err) {
      if (!(err instanceof customError)) throw err; // a bug is a 500, not a row
      results.push({ orderId, error: err.message, code: err.code ?? null });
    }
  }
  return apiResponse.sendSuccess(res, statusCodes.CREATED, message, results);
});

const proxySteadfastCreate = proxyCreate(LEGACY_PROVIDER);
const proxySteadfastBulk = proxyBulk(LEGACY_PROVIDER, "Steadfast bulk orders created");
const proxyPathaoCreate = proxyCreate(PATHAO);
const proxyPathaoBulk = proxyBulk(PATHAO, "Pathao bulk orders created");

// The legacy rows the old dashboard reads, mapped back from the location handler's items
const LEGACY_ROWS = {
  city: { message: "Cities fetched successfully", row: (i) => ({ city_id: i.id, city_name: i.name }) },
  zone: { message: "Zones fetched successfully", row: (i) => ({ zone_id: i.id, zone_name: i.name }) },
  area: {
    message: "Areas fetched successfully",
    row: (i) => ({
      area_id: i.id,
      area_name: i.name,
      ...(i.homeDelivery !== undefined ? { home_delivery_available: i.homeDelivery } : {}),
      ...(i.pickup !== undefined ? { pickup_available: i.pickup } : {}),
    }),
  },
};
const LOCATION_ID = /^[1-9]\d{0,9}$/;

/**
 * GET /courier/cities, /courier/zone/:cityId, /courier/areas/:zoneId: the same lookup and platform
 * cache as /courier-locations/pathao/... for every store (no booking, so no courierV2 gate), in the
 * legacy body {data: {data: [...]}}. COURIER_LEGACY_PROXY=false falls through to the old handler.
 */
const proxyPathaoLocations = (level, idParam = null) => asynchandeler(async (req, res, next) => {
  if (!legacyProxyEnabled()) return next();
  let parentId;
  if (idParam) {
    const raw = String(req.params[idParam] ?? "");
    if (!LOCATION_ID.test(raw)) throw new customError("Invalid id", statusCodes.BAD_REQUEST);
    parentId = Number(raw);
  }
  const provider = getProvider(PATHAO);
  const ctx = await getCourierContext(PATHAO);
  const items = await provider.lookupLocations(ctx, level, parentId);
  const { message, row } = LEGACY_ROWS[level];
  return apiResponse.sendSuccess(res, statusCodes.OK, message, { data: { data: items.map(row) } });
});

/**
 * GET /courier/order-shortinfo/:id for a courierV2 store: the stored Pathao shipment with this
 * consignment id (404 when none) and Pathao's order info for it, in the legacy field names.
 */
const proxyPathaoShortInfo = asynchandeler(async (req, res, next) => {
  if (!(await proxyActive())) return next();
  const consignmentId = String(req.params.id ?? "");
  const shipment = await Shipment.findOne({ provider: PATHAO, consignmentId }).lean();
  if (!shipment) throw new customError("Shipment not found", statusCodes.NOT_FOUND);
  const { ctx, provider } = await shipmentService.loadContext(PATHAO);
  const info = await provider.getStatus(shipmentService.providerCtx(ctx, shipment._id), { consignmentId });
  return apiResponse.sendSuccess(res, statusCodes.OK, "Order info fetched", {
    consignment_id: info.consignmentId ?? consignmentId,
    merchant_order_id: info.merchantOrderId ?? shipment.invoice ?? null,
    order_status: info.statusText ?? null,
    order_status_slug: info.providerStatus ?? null,
    updated_at: info.updatedAt ?? null,
  });
});

module.exports = {
  legacyProxyEnabled,
  proxySteadfastCreate,
  proxySteadfastBulk,
  proxyPathaoCreate,
  proxyPathaoBulk,
  proxyPathaoLocations,
  proxyPathaoShortInfo,
};
