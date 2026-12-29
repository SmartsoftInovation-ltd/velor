// The destination (city, zone, area) the Book modal starts from, for a courier with locations
// (Pathao). Best effort and never throws: staff always confirm or change it before booking.
//   1. history: the customer's last parcel with this courier to the same phone and address
//   2. auto: the courier's city match for the order's district (city only)
//   3. null: staff pick it
const Shipment = require("../../models/shipment.model");
const { buildAddress } = require("./providers/steadfast/steadfastMapper");

// Bangladeshi mobile in its stored form: digits only, the country code dropped ("01712345678")
const phoneKey = (value) => String(value ?? "").replace(/\D/g, "").replace(/^88(?=01)/, "");

// Addresses compare trimmed, with whitespace collapsed and case folded
const addressKey = (value) => String(value ?? "").replace(/\s+/g, " ").trim().toLowerCase();

const orderAddress = (order) => {
  const ship = order.shippingInfo || {};
  return buildAddress({ address: ship.address, city: ship.city, postalCode: ship.postalCode });
};

const HISTORY_SCAN = 20;

// The newest earlier shipments of this courier to this phone with a chosen zone
const recentShipments = (providerName, phone) =>
  Shipment.find({
    provider: providerName,
    status: { $ne: "failed" },
    "destination.zoneId": { $type: "number" },
    "recipient.phone": phone,
  })
    .sort({ createdAt: -1, _id: -1 })
    .limit(HISTORY_SCAN)
    .select({ recipient: 1, destination: 1 })
    .lean();

const fromHistory = async (order, provider, findShipments) => {
  const phone = phoneKey(order.shippingInfo?.phone);
  const address = addressKey(orderAddress(order));
  if (!phone || !address) return null;
  const rows = await findShipments(provider.name, phone);
  const hit = (rows || []).find((s) => addressKey(s.recipient?.address) === address);
  if (!hit) return null;
  const d = hit.destination;
  return {
    cityId: d.cityId,
    zoneId: d.zoneId,
    areaId: d.areaId ?? null,
    cityName: d.cityName ?? null,
    zoneName: d.zoneName ?? null,
    areaName: d.areaName ?? null,
    source: "history",
  };
};

/**
 * {order, provider (instance), ctx} -> {cityId, zoneId, areaId, cityName, zoneName, areaName, source}
 * or null. deps.findShipments(providerName, phone) replaces the history query (tests).
 */
const suggestDestination = async ({ order, provider, ctx }, { findShipments = recentShipments } = {}) => {
  if (!order || !provider || !provider.capabilities().locations) return null;
  try {
    const history = await fromHistory(order, provider, findShipments);
    if (history && Number.isInteger(history.cityId)) return history;
  } catch {
    console.warn("[Courier:destination] history lookup failed");
  }
  const city = await provider.suggestCity(ctx, order.shippingInfo?.city);
  if (!city) return null;
  return { cityId: city.id, zoneId: null, areaId: null, cityName: city.name ?? null, zoneName: null, areaName: null, source: "auto" };
};

module.exports = { suggestDestination, phoneKey, addressKey };
