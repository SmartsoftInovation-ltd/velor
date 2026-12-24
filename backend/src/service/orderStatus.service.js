const { customError } = require("../lib/CustomError");
const { statusCodes } = require("../constant/constant");
const { restoreStock, retakeStock } = require("./onlinePayment.service");
const { netOfReceived } = require("./returnedStock.service");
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
    await restoreStock(await netOfReceived(order));
  } else if (nextStatus && nextStatus !== "Cancelled" && wasCancelled) {
    if (!(await retakeStock(await netOfReceived(order)))) {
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
