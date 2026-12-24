// Automatic order status (FR-TR-5). Off unless the store turns it on. A confirmed courier
// status moves the order forward through the shared stock-aware path (orderStatus.service);
// it never goes backwards, never over a staff change, never to Cancelled.
const Order = require("../../models/order.model");
const ShipmentEvent = require("../../models/shipmentEvent.model");
const settings = require("../../settings/settings.service");
const { getTenantId } = require("../../tenancy/context");
const { logAudit } = require("../audit.service");
const orderStatusService = require("../orderStatus.service");

const DUPLICATE_KEY = 11000;
const ORDER_RANK = ["Pending", "Hold", "Confirmed", "Packaging", "CourierPending", "Courier", "Shipped", "Delivered"];
// awaiting_approval, exception and cancelled are deliberately absent
const TARGET = Object.freeze({
  booked: "Courier",
  in_transit: "Shipped",
  on_hold: "Shipped",
  delivered: "Delivered",
  partially_delivered: "Delivered",
});

const targetFor = (status) => (Object.prototype.hasOwnProperty.call(TARGET, status) ? TARGET[status] : null);

/** Pure. A same-status no-op counts as "backwards": nothing to write. */
const decide = (order, target) => {
  if (!target) return "none";
  if (order.orderStatus === "Cancelled") return "cancelled";
  const last = order.courier?.lastAutoStatus;
  if (last && order.orderStatus !== last) return "staff_changed";
  return ORDER_RANK.indexOf(target) <= ORDER_RANK.indexOf(order.orderStatus) ? "backwards" : "apply";
};

// The unique {shipment, dedupeKey} index makes a repeat a no-op
const note = async (shipment, text, dedupeKey, at) => {
  try {
    await ShipmentEvent.create({
      shipment: shipment._id,
      order: shipment.order,
      type: "note",
      source: "system",
      status: shipment.status,
      providerStatus: shipment.providerStatus ?? null,
      text,
      occurredAt: at,
      dedupeKey,
    });
  } catch (err) {
    if (err?.code !== DUPLICATE_KEY) throw err;
  }
};

/**
 * Called after a shipment's status changed. Never throws: a failure is one warning line and
 * the sync carries on.
 */
const applyAutoStatus = async (shipment, { now = () => new Date() } = {}) => {
  try {
    const { steadfast } = await settings.getSettings(getTenantId());
    if (steadfast?.autoUpdateOrderStatus !== true) return { result: "off" };

    const order = await Order.findById(shipment.order);
    if (!order) return { result: "none" };
    const target = targetFor(shipment.status);
    const result = decide(order, target);

    if (result === "staff_changed") {
      await note(shipment, "Order status was changed by staff; not updated", `auto-status-skip:${shipment.status}`, now());
      return { result };
    }
    if (result !== "apply") return { result };

    // Keep the follow-up owner: an automatic move is nobody's follow-up
    const { previousStatus } = await orderStatusService.changeOrderStatus(order, target, { actorId: order.followUp ?? null });
    await Order.updateOne({ _id: order._id }, { $set: { "courier.lastAutoStatus": target } });
    await note(shipment, `Order status set to ${target}`, `auto-status:${target}`, now());
    logAudit({
      user: { _id: null, name: "Courier sync" },
      action: "UPDATE",
      entityType: "order",
      entityId: order._id,
      entityLabel: order.invoiceId,
      before: { orderStatus: previousStatus },
      after: { orderStatus: target },
    });
    return { result: "applied" };
  } catch {
    console.warn(`[Courier:auto-status] failed shipment=${shipment?._id}`);
    return { result: "error" };
  }
};

module.exports = { ORDER_RANK, TARGET, targetFor, decide, applyAutoStatus };
