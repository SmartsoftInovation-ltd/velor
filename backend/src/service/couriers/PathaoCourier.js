const axios = require("axios");
const BaseCourier = require("./BaseCourier");
const Order = require("../../models/order.model");
const { customError } = require("../../lib/CustomError");
const PathaoAuth = require("./PathaoAuth");
const { apiResponse } = require("../../utils/apiResponse");
const { secretEquals } = require("../../utils/secretCompare");
const mongoose = require("mongoose");
const crypto = require("crypto");
const { ORDER_RANK } = require("./courierOrderStatus");

const CREATE_FAILED = "Failed to create Pathao order";
const MAX_COURIER_STATUS = 50;
// Same answer as a live Steadfast shipment (final review I4): the order is not booked again
const pathaoBooked = () => {
  const err = new customError("This order already has a shipment.", 409, "SHIPMENT_EXISTS");
  err.data = { provider: "pathao" };
  return err;
};
const bookingInProgress = () => {
  const err = new customError("A booking for this order is already in progress.", 409, "BOOKING_IN_PROGRESS");
  err.data = { provider: "pathao" };
  return err;
};
// A claim older than this is taken to belong to a crashed process and may be replaced
const PATHAO_CLAIM_TTL_MS = 120 * 1000;
// The create call gives up long before the claim can expire (closeout2 review I1): a hung call
// must never outlive its claim, or a retry could book a second parcel
const PATHAO_CREATE_TIMEOUT_MS = 30 * 1000;
const CLAIM_FIELDS = { "courier.pathaoClaimAt": "", "courier.pathaoClaimId": "" };
const hasPathaoTracking = (order) => order?.courier?.name === "pathao" && !!order?.courier?.trackingId;

// One atomic write: the claim is taken only when the order has no Pathao tracking id and no live
// claim. Returns the claim id, or throws the matching 409 without Pathao being called.
async function claimPathaoBooking(orderId) {
  const now = new Date();
  const claimId = crypto.randomUUID();
  const claimed = await Order.findOneAndUpdate(
    {
      _id: orderId,
      $nor: [{ "courier.name": "pathao", "courier.trackingId": { $type: "string", $ne: "" } }],
      $or: [
        { "courier.pathaoClaimAt": { $exists: false } },
        { "courier.pathaoClaimAt": null },
        { "courier.pathaoClaimAt": { $lt: new Date(now.getTime() - PATHAO_CLAIM_TTL_MS) } },
      ],
    },
    { $set: { "courier.pathaoClaimAt": now, "courier.pathaoClaimId": claimId } },
    { new: true, projection: { _id: 1 } },
  );
  if (claimed) return claimId;
  const current = await Order.findById(orderId).select("courier").lean();
  if (!current) throw new customError("Order not found", 404);
  throw hasPathaoTracking(current) ? pathaoBooked() : bookingInProgress();
}

// Released only by the request that holds it: a newer claim never matches an old claim id
async function releasePathaoClaim(orderId, claimId) {
  try {
    await Order.updateOne({ _id: orderId, "courier.pathaoClaimId": claimId }, { $unset: CLAIM_FIELDS });
  } catch {
    console.error("[Courier:pathao] claim release failed");
  }
}

class PathaoCourier extends BaseCourier {
  constructor(merchant) {
    super();
    this.merchant = merchant;
    this.baseURL = merchant.baseURL || "https://courier-api-sandbox.pathao.com";
    this.authService = new PathaoAuth(merchant);
  }

  // single order creation (BUG-076). Once Pathao accepts the parcel the booking is stored before
  // anything that can fail on order validation, the order status only ever moves forward to
  // "Courier", and an order Pathao already has is refused (409) instead of booked again.
  // Nothing from Pathao's answer, the token or an error object is logged or sent back.
  // Concurrent requests for one order (BUG-076 follow-up): an atomic per-order claim is taken
  // just before the Pathao call, so only one request reaches Pathao; the others answer 409.
  async createOrder(orderId) {
    let order;
    let claimId = null;
    let accepted = false;
    try {
      order = mongoose.isValidObjectId(orderId) ? await Order.findById(orderId) : null;
      if (!order) throw new customError("Order not found", 404);
      if (hasPathaoTracking(order)) throw pathaoBooked();
      const accessToken = await this.authService.getValidToken();
      if (!accessToken) throw new customError("Pathao token not found", 404);
      if (!this.merchant.store_id)
        throw new customError("Pathao store ID not found", 404);

      claimId = await claimPathaoBooking(order._id);

      // Make API request to create order
      const response = await axios.post(
        `${this.baseURL}/aladdin/api/v1/orders`,
        {
          store_id: this.merchant.store_id || 148890,
          recipient_name: order.shippingInfo.fullName,
          recipient_phone: order.shippingInfo.phone,
          recipient_address: order.shippingInfo.address,
          delivery_type: 48,
          item_type: 2,
          item_quantity: order.totalQuantity || 1,
          item_weight: 0.5,
          amount_to_collect: Number(order.finalAmount) || 0,
        },
        {
          timeout: PathaoCourier.createTimeoutMs,
          headers: {
            Authorization: `Bearer ${accessToken}`,
            "Content-Type": "application/json",
          },
        }
      );

      const parcel = response.data?.code === 200 ? response.data.data : null;
      if (!parcel?.consignment_id) throw new customError(CREATE_FAILED, 502);
      // Pathao has the parcel now: the claim is never released by this request, so if the write
      // below fails the order stays blocked until the claim expires
      accepted = true;

      // Keep its consignment id whatever happens next. updateOne does not run the order's
      // validators, so nothing else on the order can block it. Dotted paths keep the order's
      // other courier fields; the claim is cleared in the same write.
      const courier = {
        name: "pathao",
        trackingId: String(parcel.consignment_id),
        status: typeof parcel.order_status === "string" ? parcel.order_status.slice(0, MAX_COURIER_STATUS) : "pending",
        updatedAt: new Date(),
      };
      let stored;
      try {
        // Only while this request still holds its claim: a request that took over may already
        // have stored its own booking, which must not be overwritten
        stored = await Order.updateOne(
          { _id: order._id, "courier.pathaoClaimId": claimId },
          {
            $set: {
              "courier.name": courier.name,
              "courier.trackingId": courier.trackingId,
              "courier.status": courier.status,
              "courier.updatedAt": courier.updatedAt,
            },
            $unset: CLAIM_FIELDS,
          },
        );
      } catch {
        // Pathao has a parcel this order does not record: leave the ids for an operator to link
        // by hand (neither is a secret), and answer the fixed failure
        console.warn(`[Courier:pathao] booking not stored order=${order._id} consignment=${courier.trackingId}`);
        throw new customError(CREATE_FAILED, 500);
      }
      if (!stored?.matchedCount) {
        // The claim was taken over: leave the stored booking alone and the ids for an operator
        console.warn(`[Courier:pathao] booking not stored, claim taken over order=${order._id} consignment=${courier.trackingId}`);
        throw bookingInProgress();
      }

      // Forward only, and only from a status before "Courier". orderStatus.service has side
      // effects only on moves into or out of "Cancelled" (stock), so a conditional write is the
      // whole change here; a Cancelled order (not ranked) is left as it is.
      const rank = ORDER_RANK.indexOf(order.orderStatus);
      if (rank !== -1 && rank < ORDER_RANK.indexOf("Courier")) {
        try {
          await Order.updateOne({ _id: order._id, orderStatus: order.orderStatus }, { $set: { orderStatus: "Courier" } });
        } catch {
          console.error("[Courier:pathao] order status update failed after booking");
        }
      }
      return (await Order.findById(order._id)) || order;
    } catch (err) {
      if (claimId && !accepted) await releasePathaoClaim(order._id, claimId);
      if (err instanceof customError) {
        if (err.statusCode >= 500) console.error("[Courier:pathao] create failed");
        throw err;
      }
      console.error("[Courier:pathao] create failed");
      throw new customError(CREATE_FAILED, 500);
    }
  }

  //bulk order creation by date range
  // async bulkOrderByDate(startDate, endDate) {
  //   try {
  //     // 1. Orders
  //     const query = {};
  //     if (startDate && endDate) {
  //       query.createdAt = {
  //         $gte: new Date(startDate),
  //         $lte: new Date(endDate),
  //       };
  //     }

  //     const orders = await Order.find(query);
  //     if (!orders.length)
  //       throw new customError("No orders found in this date range", 404);

  //     const results = [];

  //     // 2. Create orders one by one
  //     for (const order of orders) {
  //       try {
  //         const createdOrder = await this.createOrder(order._id);
  //         results.push({
  //           orderId: order._id,
  //           success: true,
  //           courier: createdOrder.courier,
  //         });
  //       } catch (err) {
  //         console.error(
  //           `Failed to create Pathao order for ${order._id}:`,
  //           err.response?.data || err.message
  //         );
  //         results.push({
  //           orderId: order._id,
  //           success: false,
  //           error: err.response?.data || err.message,
  //         });
  //       }
  //     }

  //     return results;
  //   } catch (err) {
  //     console.log(err.response?.data || err.message);
  //     throw new customError(
  //       "Failed to process orders by date: " + err.message,
  //       500
  //     );
  //   }
  // }

  // bulk order create from frontend orderIds
  async bulkOrderByIds(orderIds) {
    try {
      if (!Array.isArray(orderIds) || !orderIds.length) {
        throw new customError("Order IDs array is required", 400);
      }

      // 1. find orders by ids
      const orders = await Order.find({ _id: { $in: orderIds } });

      if (!orders.length) {
        throw new customError("No orders found for given IDs", 404);
      }

      const results = [];

      // 2. create courier orders one by one
      for (const order of orders) {
        try {
          const createdOrder = await this.createOrder(order._id);
          results.push({
            orderId: order._id,
            success: true,
            courier: createdOrder.courier,
          });
        } catch (err) {
          // createOrder only throws fixed-message customErrors: nothing from Pathao is in them
          results.push({
            orderId: order._id,
            success: false,
            ...(err.code ? { code: err.code } : {}),
            error: err instanceof customError ? err.message : CREATE_FAILED,
          });
        }
      }

      return results;
    } catch (err) {
      if (err instanceof customError) throw err;
      console.error("[Courier:pathao] bulk create failed");
      throw new customError("Failed to process bulk orders", 500);
    }
  }

  // Get short info of an order by ID
  async getOrderInfo(consignmentId) {
    try {
      if (!consignmentId)
        throw new customError("Consignment ID is required", 400);

      const accessToken = await this.authService.getValidToken();
      if (!accessToken) throw new customError("Pathao token not found", 404);

      const response = await axios.get(
        `${this.baseURL}/aladdin/api/v1/orders/${consignmentId}/info`,
        {
          headers: {
            Authorization: `Bearer ${accessToken}`,
          },
        }
      );

      return response.data;
    } catch (err) {
      if (err instanceof customError) throw err;
      console.error("[Courier:pathao] order info failed");
      throw new customError("Failed to get Pathao order info", 500);
    }
  }

  // Handle Pathao webhook
  // `secret` is the store's own webhook secret; there is no global fallback,
  // so one store's secret can never authenticate another store's hook.
  async handlePathaoWebhook(req, res, secret) {
    try {
      const signature = req.headers["x-pathao-signature"];
      // 1. Verify signature — an unset secret must reject, never fall back
      if (!secretEquals(signature, secret)) {
        return res.status(401).json({ error: "Invalid signature" });
      }
      res.setHeader("X-Pathao-Merchant-Webhook-Integration-Secret", secret);
      res.status(202).json({ message: "ok" });

      await this.processWebhook(req.body);
    } catch {
      // Fixed text only (close-out review I1): the body carries the customer's name, phone and address
      console.error("[Courier:pathao] webhook failed");
      if (!res.headersSent) return res.status(500).json({ error: "Server error" });
    }
    return undefined;
  }

  // background processor. Logs fixed strings and ids only: never the body, the order or an error.
  async processWebhook(body) {
    try {
      const consignmentId = body?.consignment_id;
      const orderStatus = body?.order_status;
      if (!consignmentId || typeof orderStatus !== "string" || !orderStatus) return;

      await Order.findOneAndUpdate(
        { "courier.trackingId": String(consignmentId) },
        { $set: { "courier.status": orderStatus.slice(0, MAX_COURIER_STATUS), "courier.updatedAt": new Date() } },
      );
    } catch {
      console.error("[Courier:pathao] webhook update failed");
    }
  }
}

// Read at call time so a test can shorten it; production always uses the constant
PathaoCourier.createTimeoutMs = PATHAO_CREATE_TIMEOUT_MS;
PathaoCourier.PATHAO_CREATE_TIMEOUT_MS = PATHAO_CREATE_TIMEOUT_MS;
PathaoCourier.PATHAO_CLAIM_TTL_MS = PATHAO_CLAIM_TTL_MS;

module.exports = PathaoCourier;
