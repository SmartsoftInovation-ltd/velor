// ShipmentService (backend-design section 3). This file starts with the preview
// (H2 core, no Steadfast call); booking, finalize, reconcile and retry build on
// prepareBooking so the eligibility and mapping rules live in one place.
const Order = require("../../models/order.model");
const Shipment = require("../../models/shipment.model");
const { customError } = require("../../lib/CustomError");
const { getCourierContext } = require("../../integrations/config");
const { getProvider } = require("./providers");
const { bookableStatuses, eligibilityReasons, buildBookingInput, invoiceFor } = require("./bookingInput");
const { computeCodAmount, toCreateOrderPayload } = require("./providers/steadfast/steadfastMapper");

const PROVIDER = "steadfast";

const loadContext = async () => {
  const ctx = await getCourierContext(PROVIDER);
  return { ctx, provider: getProvider(PROVIDER) };
};

// The active shipment holds the per-order lock; the latest failed one is retried in place.
const findBookingState = async (orderId) => {
  const [activeShipment, failedShipment] = await Promise.all([
    Shipment.findOne({ order: orderId, active: true }).lean(),
    Shipment.findOne({ order: orderId, status: "failed" }).sort({ createdAt: -1 }).lean(),
  ]);
  return { activeShipment, failedShipment };
};

// Each Steadfast-side cancel frees the order for a rebook with a new invoice (FR-SH-10).
const nextAttempt = async (orderId) => 1 + (await Shipment.countDocuments({ order: orderId, status: "cancelled" }));

/**
 * Everything a booking needs, without calling Steadfast.
 * opts.attempt: the attempt to build for (retry passes shipment.attempt so the invoice stays the same);
 * opts.ignoreFailed: a retry of the failed shipment itself is not blocked by it.
 * Returns { order, ctx, provider, state, attempt, reasons, eligible, input, codOriginal, mapped }
 * where input/mapped are null when the order is not eligible.
 */
const prepareBooking = async (orderId, overrides = {}, { attempt, ignoreFailed = false } = {}) => {
  const { ctx, provider } = await loadContext();
  const order = await Order.findById(orderId).lean();
  if (!order) throw new customError("Order not found", 404);

  const state = await findBookingState(order._id);
  const reasons = eligibilityReasons(order, {
    bookable: bookableStatuses(ctx.options.bookableFrom),
    activeShipment: state.activeShipment,
    failedShipment: ignoreFailed ? null : state.failedShipment,
  });
  const eligible = reasons.length === 0;
  const resolvedAttempt = attempt ?? (await nextAttempt(order._id));

  let input = null;
  let codOriginal = null;
  let mapped = null;
  if (eligible) {
    ({ input, codOriginal } = buildBookingInput(order, ctx.options, overrides, { attempt: resolvedAttempt }));
    // The mapper is the only source of the create_order body
    mapped = toCreateOrderPayload(input);
  }
  return { order, ctx, provider, state, attempt: resolvedAttempt, reasons, eligible, input, codOriginal, mapped };
};

const previewBooking = async (orderId, overrides = {}) => {
  const p = await prepareBooking(orderId, overrides);
  if (!p.eligible) {
    const cod = computeCodAmount({
      paymentMethod: p.order.paymentMethod,
      paymentStatus: p.order.paymentStatus,
      finalAmount: p.order.finalAmount,
      paidAmount: 0,
    });
    return {
      eligible: false,
      reasons: p.reasons,
      invoice: invoiceFor(p.order, p.attempt),
      codAmount: cod.ok ? cod.codAmount : null,
      codOriginal: null,
      payload: null,
      fields: {},
      warnings: [],
    };
  }
  return {
    eligible: true,
    reasons: [],
    invoice: p.input.invoice,
    codAmount: p.input.codAmount,
    codOriginal: p.codOriginal,
    payload: p.mapped.ok ? p.mapped.payload : null,
    fields: p.mapped.ok ? {} : p.mapped.fields,
    warnings: p.mapped.warnings,
  };
};

module.exports = { loadContext, findBookingState, prepareBooking, previewBooking };
