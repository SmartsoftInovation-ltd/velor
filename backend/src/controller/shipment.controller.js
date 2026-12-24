// /shipments (internal-api-contracts sections 1-2). Business rules live in ShipmentService;
// this file checks the COD permission, shapes responses and writes the audit entry.
// Errors are thrown, never caught: the global handler sends their code and data.
const { asynchandeler } = require("../lib/asyncHandeler");
const { apiResponse } = require("../utils/apiResponse");
const { customError } = require("../lib/CustomError");
const { statusCodes } = require("../constant/constant");
const { hasPermission } = require("../middleware/checkPermission.middleware");
const { logAudit } = require("../service/audit.service");
const shipmentService = require("../service/couriers/shipment.service");
const { toShipmentDto, toEventDto } = require("../service/couriers/shipmentDto");
const { getProvider } = require("../service/couriers/providers");

const can = (req) => (moduleName, action) => hasPermission(req.user, moduleName, action);
const dto = (req, shipment) => toShipmentDto(shipment, { provider: getProvider("steadfast"), can: can(req) });
const actorOf = (req) => ({ id: req.user._id, name: req.user.name });

const UNKNOWN_MESSAGE = "Steadfast is slow to answer; we are checking the booking";

// A changed COD amount needs a second permission on top of the route's courier-delivery:add
const assertCodPermission = (req, overrides) => {
  if (overrides.codAmount !== undefined && !hasPermission(req.user, "courier-delivery", "edit")) {
    throw new customError("Changing the COD amount needs the courier-delivery edit permission", statusCodes.FORBIDDEN);
  }
};

const settledStatus = (outcome, okStatus) => (outcome === "booked" ? okStatus : statusCodes.ACCEPTED);
const settledMessage = (outcome) => (outcome === "booked" ? "Shipment booked" : UNKNOWN_MESSAGE);

// Re-read with createdBy populated, so the booking answer matches GET /shipments/:id
const settledDto = async (req, shipment) => dto(req, await shipmentService.getShipment(shipment._id));

// @desc  H1: orders that can be booked now (cursor paged)
exports.listReady = asynchandeler(async (req, res) => {
  const { items, nextCursor } = await shipmentService.listReady(req.query);
  const data = {
    items: items.map(({ order, codAmount, eligible, reasons, fields, retryShipmentId }) => ({
      orderId: String(order._id),
      invoiceId: order.invoiceId ?? null,
      orderStatus: order.orderStatus,
      paymentStatus: order.paymentStatus ?? null,
      recipient: {
        name: order.shippingInfo?.fullName ?? null,
        phone: order.shippingInfo?.phone ?? null,
        address: order.shippingInfo?.address ?? null,
      },
      codAmount,
      itemsCount: Array.isArray(order.items) ? order.items.length : 0,
      createdAt: order.createdAt ? new Date(order.createdAt).toISOString() : null,
      eligible,
      reasons,
      fields,
      retryShipmentId,
    })),
    nextCursor,
  };
  return apiResponse.sendSuccess(res, statusCodes.OK, "Orders ready to book", data);
});

// @desc  H2: the Steadfast payload and checks for one order, without calling Steadfast
exports.preview = asynchandeler(async (req, res) => {
  const result = await shipmentService.previewBooking(req.body.orderId, req.body.overrides, {
    shipmentId: req.body.shipmentId,
  });
  return apiResponse.sendSuccess(res, statusCodes.OK, "Booking preview", result);
});

// The audit entry of one new booking. Shared by H3 and the legacy bulk proxy, so both
// write the same fields.
const auditBooking = (req, shipment) =>
  logAudit({
    req,
    action: "CREATE",
    entityType: "shipment",
    entityId: shipment._id,
    entityLabel: shipment.invoice,
    after: {
      status: shipment.status,
      invoice: shipment.invoice,
      consignmentId: shipment.consignmentId ?? null,
      codAmount: shipment.codAmount,
      ...(shipment.codOverride
        ? { codOverride: { original: shipment.codOverride.original, reason: shipment.codOverride.reason } }
        : {}),
    },
  });
exports.auditBooking = auditBooking;

// @desc  H3: book one order. 201 booked, 202 when Steadfast's answer is still unknown
exports.book = asynchandeler(async (req, res) => {
  const { orderId, overrides } = req.body;
  assertCodPermission(req, overrides);
  const { shipment, outcome } = await shipmentService.bookOne(orderId, {
    overrides,
    actor: actorOf(req),
    canOverrideCod: hasPermission(req.user, "courier-delivery", "edit"),
  });

  auditBooking(req, shipment);

  return apiResponse.sendSuccess(res, settledStatus(outcome, statusCodes.CREATED), settledMessage(outcome), await settledDto(req, shipment));
});

// @desc  H13: retry a failed booking on the same document and invoice
exports.retry = asynchandeler(async (req, res) => {
  const { overrides } = req.body;
  assertCodPermission(req, overrides);
  const { shipment, outcome } = await shipmentService.retry(req.params.id, {
    overrides,
    actor: actorOf(req),
    canOverrideCod: hasPermission(req.user, "courier-delivery", "edit"),
  });

  logAudit({
    req,
    action: "UPDATE",
    entityType: "shipment",
    entityId: shipment._id,
    entityLabel: shipment.invoice,
    before: { status: "failed" },
    after: { status: shipment.status },
  });

  return apiResponse.sendSuccess(res, settledStatus(outcome, statusCodes.OK), settledMessage(outcome), await settledDto(req, shipment));
});

// @desc  H9: one shipment
exports.getOne = asynchandeler(async (req, res) => {
  const shipment = await shipmentService.getShipment(req.params.id);
  return apiResponse.sendSuccess(res, statusCodes.OK, "Shipment", dto(req, shipment));
});

// @desc  H10: the stored timeline, oldest first (no Steadfast call)
exports.listEvents = asynchandeler(async (req, res) => {
  const events = await shipmentService.listEvents(req.params.id);
  return apiResponse.sendSuccess(res, statusCodes.OK, "Shipment events", {
    items: events.map(toEventDto),
    trackingFetchedAt: null,
  });
});

// @desc  H11: every shipment of one order, newest first
exports.listByOrder = asynchandeler(async (req, res) => {
  const shipments = await shipmentService.listByOrder(req.params.orderId);
  return apiResponse.sendSuccess(res, statusCodes.OK, "Order shipments", { items: shipments.map((s) => dto(req, s)) });
});
