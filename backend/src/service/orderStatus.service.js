const { customError } = require("../lib/CustomError");
const { statusCodes } = require("../constant/constant");
const { restoreStock, retakeStock } = require("./onlinePayment.service");
// Not destructured: the race tests interleave a receive inside netOfReceived
const returnedStock = require("./returnedStock.service");
const Order = require("../models/order.model");
const { editShipping } = require("../utils/shippingInfo.util");

/**
 * Applies a status change and/or a shipping edit to a loaded Order document
 * and saves it. Shared by the staff order screen and (later) courier sync, so
 * stock moves the same way whoever changes the status.
 *
 * nextStatus may be falsy (a shipping-only edit from the Edit form); shippingInfo
 * may be undefined (the status picker sends only the status).
 *
 * No audit and no response here: the caller does those.
 *
 * @returns {Promise<{ order, previousStatus, previousShipping }>}
 */
const changeOrderStatus = async (order, nextStatus, { actorId = null, shippingInfo = undefined } = {}) => {
  // A cancelled order's goods go back on the shelf and stop counting as sold
  // (totalSales); a delivered order's goods left with the customer, so its
  // stock stays as it is. Only the move into or out of "Cancelled" touches
  // stock, so cancelling twice gives nothing back twice, and an order brought
  // back from "Cancelled" takes its stock again (refused if it is gone).
  // A line takes stock from its variant when it has one, otherwise its product,
  // the same as checkout took it.
  // Units a courier return already put back (H16) are not moved again, in either direction.
  const wasCancelled = order.orderStatus === "Cancelled";
  if (nextStatus === "Cancelled" && !wasCancelled) {
    // Claim the cancel before reading what a courier return already gave back. An H16 receive
    // writes this order inside its transaction and adds stock only while the order is not
    // Cancelled, so whichever commits first, the other sees it: the units come back once. A screen
    // loaded before someone else changed the status loses the claim and must reload.
    const loadedStatus = order.orderStatus;
    const claim = await Order.updateOne({ _id: order._id, orderStatus: loadedStatus }, { $set: { orderStatus: "Cancelled" } });
    if (claim.matchedCount === 0) {
      throw new customError("This order changed while you were editing it. Reload and try again.", statusCodes.CONFLICT, "ORDER_CHANGED");
    }
    try {
      await restoreStock(await returnedStock.netOfReceived(order));
    } catch (err) {
      // Otherwise the order stays Cancelled with its stock never given back, and a retry is a no-op
      await Order.updateOne({ _id: order._id, orderStatus: "Cancelled" }, { $set: { orderStatus: loadedStatus } });
      throw err;
    }
  } else if (nextStatus && nextStatus !== "Cancelled" && wasCancelled) {
    if (!(await retakeStock(await returnedStock.netOfReceived(order)))) {
      throw new customError(
        "Not enough stock left to bring this order back",
        statusCodes.CONFLICT,
      );
    }
  }

  // Update order fields. Either may come alone: the status picker sends only
  // the status, the Edit form only the shipping details.
  const previousStatus = order.orderStatus;
  const previousShipping = order.shippingInfo?.toObject?.() ?? order.shippingInfo ?? {};
  if (nextStatus) order.orderStatus = nextStatus;
  order.followUp = actorId;
  if (shippingInfo !== undefined) {
    order.shippingInfo = editShipping(previousShipping, shippingInfo);
    order.orderType = "complete";
    order.isAutoPlaced = false;
  }

  await order.save();

  return { order, previousStatus, previousShipping };
};

module.exports = { changeOrderStatus };
