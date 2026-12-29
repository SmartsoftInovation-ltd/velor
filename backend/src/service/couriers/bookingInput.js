// Pure: Order + booking options -> Sprint 1 BookingInput, eligibility and the
// stored "as sent" snapshot. No Mongo, no HTTP.
const {
  buildInvoice, buildAddress, buildItemDescription, computeCodAmount,
} = require("./providers/steadfast/steadfastMapper");

const BOOKABLE_ORDER_STATUSES = ["Confirmed", "Packaging", "CourierPending"];
const BOOKABLE_FROM = { confirmed: "Confirmed", packaging: "Packaging", courier_pending: "CourierPending" };

// The store picks the first status it books from; every later one stays bookable.
const bookableStatuses = (bookableFrom = "confirmed") => {
  const start = BOOKABLE_ORDER_STATUSES.indexOf(BOOKABLE_FROM[bookableFrom]);
  return BOOKABLE_ORDER_STATUSES.slice(start < 0 ? 0 : start);
};

// Steadfast accepts [A-Za-z0-9_-] only; anything else becomes "-". A rebook after
// a cancel is attempt 2, 3... and gets -R1, -R2... (FR-SH-10).
const invoiceFor = (order, attempt = 1) => {
  const base = String(order.invoiceId ?? "").replace(/[^A-Za-z0-9_-]/g, "-");
  if (base === "") return null;
  return buildInvoice(base, attempt - 1);
};

const itemLines = (order) =>
  (Array.isArray(order.items) ? order.items : []).map((item) => ({
    name: item.product?.name ?? item.name ?? "Item",
    quantity: Number(item.quantity) || 1,
    variant: [item.size, item.color].filter(Boolean).join(" / ") || undefined,
  }));

const totalLotOf = (order) => {
  const lines = itemLines(order);
  if (lines.length === 0) return undefined;
  return lines.reduce((sum, l) => sum + Math.max(1, Math.trunc(l.quantity)), 0);
};

const codFor = (order) =>
  computeCodAmount({
    paymentMethod: order.paymentMethod,
    paymentStatus: order.paymentStatus,
    finalAmount: order.finalAmount,
    // Order has no paid-advance field (Ruling: COD = finalAmount)
    paidAmount: 0,
  });

const COD_MESSAGES = {
  UNPAID_ONLINE_ORDER: "An online-payment order must be paid before it ships.",
  INVALID_AMOUNT: "The order's amount is not a valid COD amount.",
};

// Every reason that stops a booking, in a fixed order; empty means eligible.
// returnReceived: a courier return of this order was received into stock (final review I4).
const eligibilityReasons = (order, { bookable, activeShipment = null, failedShipment = null, returnReceived = false }) => {
  const reasons = [];
  if (activeShipment) {
    reasons.push({ code: "ALREADY_SHIPPED", message: "This order already has an active shipment." });
  } else if (failedShipment) {
    reasons.push({ code: "RETRY_EXISTING", message: "This order has a failed booking. Retry it instead." });
  }
  if (returnReceived) {
    reasons.push({
      code: "RETURN_RECEIVED",
      message: "A return of this order was already received into stock. Create a new order to send it again.",
    });
  }
  if (!bookable.includes(order.orderStatus)) {
    reasons.push({
      code: "ORDER_STATUS",
      message: `Orders in ${order.orderStatus} can't be booked (bookable: ${bookable.join(", ")}).`,
    });
  }
  if (invoiceFor(order) === null) reasons.push({ code: "NO_INVOICE", message: "This order has no invoice number." });
  const cod = codFor(order);
  if (!cod.ok) reasons.push({ code: cod.reason, message: COD_MESSAGES[cod.reason] });
  return reasons;
};

// Call only for an eligible order: the computed COD is assumed valid.
const buildBookingInput = (order, options = {}, overrides = {}, { attempt = 1 } = {}) => {
  const ship = order.shippingInfo || {};
  const computed = codFor(order).codAmount;
  const hasCodOverride = overrides.codAmount !== undefined && overrides.codAmount !== null;
  const hasNoteOverride = typeof overrides.note === "string";
  const lines = itemLines(order);
  const input = {
    invoice: invoiceFor(order, attempt),
    recipient: {
      name: ship.fullName,
      phone: overrides.phone ?? ship.phone,
      altPhone: null,
      email: ship.email || null,
      address: overrides.address ?? buildAddress({ address: ship.address, city: ship.city, postalCode: ship.postalCode }),
    },
    codAmount: hasCodOverride ? overrides.codAmount : computed,
    note: hasNoteOverride ? overrides.note : ship.note ?? null,
    // An override note is the complete final note: staff edited the preview, which already
    // carries the store's default, so composing it again would prefix the default twice
    defaultNote: hasNoteOverride ? null : options.defaultNote,
    itemDescription: buildItemDescription(lines) || undefined,
    totalLot: totalLotOf(order),
    deliveryType: overrides.deliveryType ?? options.defaultDeliveryType ?? "home",
    exchange: false,
  };
  return { input, codOriginal: hasCodOverride ? computed : null };
};

// What the Shipment stores "as sent": the normalised values Steadfast received.
const snapshotFromPayload = (payload, input) => ({
  recipient: {
    name: payload.recipient_name,
    phone: payload.recipient_phone,
    altPhone: payload.alternative_phone ?? null,
    email: payload.recipient_email ?? null,
    address: payload.recipient_address,
  },
  codAmount: payload.cod_amount,
  note: payload.note ?? null,
  itemDescription: payload.item_description ?? null,
  totalLot: payload.total_lot ?? null,
  deliveryType: input.deliveryType ?? "home",
});

// Re-sends exactly the stored parcel: the note is already composed, so no default note is added again.
const inputFromSnapshot = (shipment) => ({
  invoice: shipment.invoice,
  recipient: {
    name: shipment.recipient?.name,
    phone: shipment.recipient?.phone,
    altPhone: shipment.recipient?.altPhone ?? null,
    email: shipment.recipient?.email ?? null,
    address: shipment.recipient?.address,
  },
  codAmount: shipment.codAmount,
  note: shipment.note ?? null,
  defaultNote: null,
  itemDescription: shipment.itemDescription ?? undefined,
  totalLot: shipment.totalLot ?? undefined,
  deliveryType: shipment.deliveryType ?? "home",
  exchange: false,
});

module.exports = {
  BOOKABLE_ORDER_STATUSES, bookableStatuses, invoiceFor, itemLines, totalLotOf, eligibilityReasons,
  buildBookingInput, snapshotFromPayload, inputFromSnapshot,
};
