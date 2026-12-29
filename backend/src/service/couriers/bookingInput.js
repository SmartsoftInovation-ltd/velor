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

// Review M1: a failed booking whose failure was UNCERTAIN (the courier never said yes or no, and
// checking could not confirm it) may still be a parcel with that courier. Only its own courier
// may retry it; no other courier may book the order. A definite refusal (validation, account
// stop, never sent, refused before acceptance) frees the order for the other courier.
const UNCERTAIN_FAILURE_CODES = Object.freeze(["COURIER_UNCONFIRMED"]);
// Saved before COURIER_UNCONFIRMED existed: reconcile's exhaustion wrote COURIER_UNAVAILABLE
const LEGACY_UNCONFIRMED = /could not confirm/i;
// Required lazily: the providers load this module
const labelOf = (name) => {
  try {
    return require("./providers").getProvider(name).label;
  } catch {
    return name;
  }
};
const isUncertainFailure = (s) => Boolean(s && s.status === "failed" && s.error && (
  UNCERTAIN_FAILURE_CODES.includes(s.error.code)
  || (s.error.code === "COURIER_UNAVAILABLE" && LEGACY_UNCONFIRMED.test(s.error.message ?? ""))
));
// The same rule as a Mongo filter (status "failed" is the caller's)
const uncertainFailureMatch = () => ({
  $or: [
    { "error.code": { $in: [...UNCERTAIN_FAILURE_CODES] } },
    { "error.code": "COURIER_UNAVAILABLE", "error.message": LEGACY_UNCONFIRMED },
  ],
});

// Every reason that stops a booking, in a fixed order; empty means eligible.
// returnReceived: a courier return of this order was received into stock (final review I4).
// provider: the courier this booking would use. A failed shipment asks for a retry only on its
// own courier; booking the order with the other courier makes a new shipment (D8). Without a
// provider every failed shipment asks for a retry, as before.
// uncertainShipment: a failed booking of ANOTHER courier whose failure was uncertain (M1).
const eligibilityReasons = (order, {
  bookable, activeShipment = null, failedShipment = null, uncertainShipment = null, returnReceived = false, provider = null,
}) => {
  const reasons = [];
  const retryHere = failedShipment && (provider == null || failedShipment.provider === provider);
  const elsewhere = uncertainShipment && (provider == null || uncertainShipment.provider !== provider) ? uncertainShipment : null;
  if (activeShipment) {
    reasons.push({ code: "ALREADY_SHIPPED", message: "This order already has an active shipment." });
  } else if (retryHere) {
    reasons.push({ code: "RETRY_EXISTING", message: "This order has a failed booking. Retry it instead." });
  } else if (elsewhere) {
    const label = labelOf(elsewhere.provider);
    reasons.push({
      code: "UNCONFIRMED_ELSEWHERE",
      message: `${label} could not confirm an earlier booking of this order, so it may already be a ${label} parcel. Check the ${label} portal and retry it with ${label}.`,
    });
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

// Call only for an eligible order: the computed COD is assumed valid. capabilities: the chosen
// provider's; they decide which courier-specific fields the input carries (Pathao: store, weight,
// item type, speed, quantity, destination). A courier ignores the keys its mapper does not read.
const buildBookingInput = (order, options = {}, overrides = {}, { attempt = 1, capabilities = {} } = {}) => {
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
    // A paid order collects nothing at the door; the district helps a short address
    prepaid: order.paymentStatus === "success",
    district: ship.city || null,
  };
  const caps = capabilities || {};
  // null lets the provider fall back to the store saved in Courier Settings
  if (caps.stores) input.storeId = overrides.storeId ?? null;
  if (caps.weightUnit === "kg") input.weightKg = overrides.weightKg ?? options.defaultWeightKg ?? 0.5;
  if (caps.locations) {
    input.destination = overrides.destination ?? null;
    input.itemType = overrides.itemType ?? options.defaultItemType ?? "parcel";
    input.deliverySpeed = overrides.deliverySpeed ?? options.defaultDeliverySpeed ?? "normal";
    input.itemQuantity = overrides.itemQuantity ?? totalLotOf(order) ?? 1;
  }
  return { input, codOriginal: hasCodOverride ? computed : null };
};

// What the Shipment stores "as sent" for Steadfast; the body lives with the provider (snapshot()).
const { snapshotFromPayload } = require("./providers/steadfast/steadfastProvider");

const SNAPSHOT_COURIER_FIELDS = ["storeId", "destination", "weightKg", "itemType", "deliverySpeed", "itemQuantity"];

// Re-sends exactly the stored parcel: the note is already composed, so no default note is added again.
// The courier-specific fields (Pathao) are copied only when the document has them.
const inputFromSnapshot = (shipment) => ({
  ...Object.fromEntries(SNAPSHOT_COURIER_FIELDS.filter((k) => shipment[k] != null).map((k) => [k, shipment[k]])),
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
  UNCERTAIN_FAILURE_CODES,
  isUncertainFailure,
  uncertainFailureMatch,
  BOOKABLE_ORDER_STATUSES, bookableStatuses, invoiceFor, itemLines, totalLotOf, eligibilityReasons,
  buildBookingInput, snapshotFromPayload, inputFromSnapshot,
};
