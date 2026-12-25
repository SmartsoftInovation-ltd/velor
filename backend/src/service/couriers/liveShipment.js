// Orders that already hold a live courier shipment (final review I4). A Steadfast v2 booking
// leaves the order in CourierPending (it never writes orderStatus, BUG-073), so the Pathao
// booking list and the Pathao create routes would otherwise offer it and book it a second time,
// overwriting order.courier and dropping the Steadfast link. "Live" is the per-order booking
// lock's own rule: any status but failed or cancelled.
const mongoose = require("mongoose");
const Shipment = require("../../models/shipment.model");

/**
 * Of the given order ids, the ones with a live shipment, as a Map of order id (string) to
 * { _id, status }. Malformed ids are ignored. Runs in the caller's tenant context.
 */
async function liveShipmentsByOrder(orderIds) {
  const ids = orderIds.filter((id) => mongoose.isValidObjectId(id));
  if (!ids.length) return new Map();
  const rows = await Shipment.find({ order: { $in: ids }, active: true, status: { $nin: Shipment.INACTIVE_STATUSES } })
    .select("_id order status")
    .lean();
  return new Map(rows.map((s) => [String(s.order), { _id: s._id, status: s.status }]));
}

module.exports = { liveShipmentsByOrder };
