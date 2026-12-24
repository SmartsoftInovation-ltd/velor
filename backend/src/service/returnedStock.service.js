// What a courier return already gave back to stock, so a later cancel, un-cancel or delete of the
// order moves only the rest (the same unit never comes back twice). Reads CourierReturn directly
// and loads nothing of the courier services, so the order path stays light. Runs inside a tenant.
const CourierReturn = require("../models/courierReturn.model");

const idOf = (ref) => ref?._id ?? ref;
const keyOf = (product, variant) => `${String(idOf(product))}:${variant ? String(idOf(variant)) : null}`;

/** Units received per order line: Map<"<product>:<variant|null>", n>. */
const receivedQuantities = async (orderId) => {
  const rows = await CourierReturn.find({ orderId }).select("product variant receivedQuantity").lean();
  const received = new Map();
  for (const row of rows) {
    const key = keyOf(row.product, row.variant);
    received.set(key, (received.get(key) ?? 0) + (row.receivedQuantity || 0));
  }
  return received;
};

/**
 * The order's lines less what was already received, oldest line first, zero lines dropped. A line
 * is only reduced by what is left of its line's received units (two lines of one product share them).
 */
const netOfReceived = async (order) => {
  const left = await receivedQuantities(order._id);
  const net = [];
  for (const item of order.items ?? []) {
    const key = keyOf(item.product, item.variant);
    const take = Math.min(left.get(key) ?? 0, item.quantity);
    if (take) left.set(key, left.get(key) - take);
    const quantity = item.quantity - take;
    if (quantity > 0) net.push({ product: item.product, variant: item.variant, quantity });
  }
  return net;
};

module.exports = { receivedQuantities, netOfReceived, keyOf };
