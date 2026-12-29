const mongoose = require("mongoose");
const Cart = require("../models/cart.model");
const IncompleteOrder = require("../models/incompleteOrder.model");
const { customError } = require("../lib/CustomError");
const { asynchandeler } = require("../lib/asyncHandeler");
const { apiResponse } = require("../utils/apiResponse");
const { statusCodes } = require("../constant/constant");
const { emitToTenant } = require("../socket/socket");
const { getTenantId } = require("../tenancy/context");
const { refreshCatalogue } = require("../service/onlinePayment.service");
const { enqueueOrderNotifications } = require("../service/orderNotification.service");
const { commitOrder, priceCart, findDelivery } = require("./shopOrder.controller");
const { editShipping } = require("../utils/shippingInfo.util");
const { dateRangeMatch } = require("../utils/dateRange.util");

// What a started checkout holds (shopper's own fields on the website)
const INCOMPLETE_FIELDS = ["fullName", "phone", "email", "address", "city"];

// A checkout shows here once the shopper has stopped typing for this long
const QUIET_MS = 60 * 1000;

const findIncomplete = async (id) => {
  const row = mongoose.isValidObjectId(id) ? await IncompleteOrder.findById(id) : null;
  if (!row) throw new customError("Incomplete order not found", statusCodes.NOT_FOUND);
  return row;
};

/**
 * Checkouts shoppers started on the website and left without ordering, newest
 * first. One still being typed in (changed in the last minute) is not listed yet.
 * `from` / `to` narrow it to checkouts last changed in that range; `total` and
 * `totalAmount` cover the whole filtered set, not just this page.
 */
exports.list = asynchandeler(async (req, res) => {
  const page = Math.max(1, Math.floor(Number(req.query.page)) || 1);
  const limit = Math.min(100, Math.max(1, Math.floor(Number(req.query.limit)) || 50));
  const quietBefore = new Date(Date.now() - QUIET_MS);
  const range = dateRangeMatch(req.query) ?? {};
  const before = range.$lte && range.$lte < quietBefore ? range.$lte : quietBefore;
  const filter = { updatedAt: { ...range, $lte: before } };

  const [items, total, [sum]] = await Promise.all([
    IncompleteOrder.find(filter)
      .sort({ updatedAt: -1, _id: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .populate("deliveryCharge", "name")
      .lean(),
    IncompleteOrder.countDocuments(filter),
    IncompleteOrder.aggregate([{ $match: filter }, { $group: { _id: null, amount: { $sum: "$finalAmount" } } }]),
  ]);

  return apiResponse.sendSuccess(res, statusCodes.OK, "Incomplete orders", {
    items: items.map((row) => ({ ...row, orderStatus: "Incomplete" })),
    total,
    totalAmount: sum?.amount ?? 0,
    page,
    hasMore: page * limit < total,
  });
});

/** One started checkout, for the dashboard's View */
exports.getOne = asynchandeler(async (req, res) => {
  const row = await findIncomplete(req.params.id);
  await row.populate("deliveryCharge", "name");
  return apiResponse.sendSuccess(res, statusCodes.OK, "Incomplete order", { ...row.toObject(), orderStatus: "Incomplete" });
});

/**
 * Staff correct the checkout details (name, phone, email, address, city), e.g.
 * after calling the shopper, before converting it. The list position is kept:
 * the row is not treated as freshly typed, so it does not vanish for a minute.
 */
exports.update = asynchandeler(async (req, res) => {
  const row = await findIncomplete(req.params.id);
  const current = row.shippingInfo?.toObject?.() ?? {};
  const shippingInfo = editShipping(current, req.body?.shippingInfo, INCOMPLETE_FIELDS);
  await IncompleteOrder.updateOne({ _id: row._id }, { $set: { shippingInfo } }, { timestamps: false });
  const saved = await IncompleteOrder.findById(row._id).populate("deliveryCharge", "name").lean();
  return apiResponse.sendSuccess(res, statusCodes.OK, "Incomplete order updated", { ...saved, orderStatus: "Incomplete" });
});

exports.remove = asynchandeler(async (req, res) => {
  const row = await findIncomplete(req.params.id);
  await row.deleteOne();
  return apiResponse.sendSuccess(res, statusCodes.OK, "Incomplete order deleted", { _id: row._id });
});

const GUEST_CART_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * The shopper's bag became this order, as a website checkout empties it. The
 * cart stays as an empty record carrying when that happened, so the storefront
 * can drop the same lines from the browser's copy of the bag; without it the
 * shopper would come back to the old items and could order them twice.
 */
const clearConvertedCart = (row, invoiceId) => {
  const owner = row.user ? { user: row.user } : { guestId: row.guestId };
  if (!owner.user && !owner.guestId) return null;
  return Cart.findOneAndUpdate(
    owner,
    {
      $set: { items: [], subTotal: 0, couponCode: null, discountAmount: 0, convertedAt: new Date(), convertedInvoiceId: invoiceId },
      $setOnInsert: { user: row.user ?? null, guestId: row.user ? null : row.guestId, expiresAt: row.user ? null : new Date(Date.now() + GUEST_CART_TTL_MS) },
    },
    { upsert: true },
  );
};

/**
 * Turns an incomplete order into a real one: Pending, cash on delivery, priced
 * at today's prices, with its stock taken and an invoice written the same way a
 * website checkout does. Refused if an item is no longer available or in stock.
 */
exports.convert = asynchandeler(async (req, res) => {
  const row = await findIncomplete(req.params.id);
  if (!row.items.length) throw new customError("This order has no items", statusCodes.BAD_REQUEST);

  const { items, subtotal, totalQuantity } = await priceCart({
    items: row.items.map(({ product, variant, quantity }) => ({ product, variant, quantity })),
  });
  // A delivery option the shop has since removed is left off rather than blocking the order
  const delivery = row.deliveryCharge ? await findDelivery(String(row.deliveryCharge)).catch(() => null) : null;
  const shippingInfo = Object.fromEntries(
    Object.entries(row.shippingInfo?.toObject?.() ?? row.shippingInfo ?? {}).filter(([, value]) => value),
  );

  const { order, finalAmount } = await commitOrder({
    userId: row.user,
    guestId: row.user ? null : row.guestId,
    items,
    shippingInfo,
    subtotal,
    totalQuantity,
    delivery,
    paymentMethod: "cod",
    storefrontHost: row.storefrontHost,
  });

  await row.deleteOne();
  await clearConvertedCart(row, order.invoiceId);
  await refreshCatalogue();
  emitToTenant(getTenantId(), "orderPlaced", { invoiceId: order.invoiceId, finalAmount });
  // The shopper's SMS and email, as if they had finished the checkout themselves
  await enqueueOrderNotifications(order);

  return apiResponse.sendSuccess(res, statusCodes.CREATED, "Order created", {
    order: { _id: order._id, invoiceId: order.invoiceId, orderStatus: order.orderStatus, finalAmount },
  });
});
