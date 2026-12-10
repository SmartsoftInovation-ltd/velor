const SmsLog = require("../models/smsLog.model");
const StoreInformation = require("../models/storeInformation.model");
const { smsQueue } = require("../queues/sms.queue");
const { emailQueue } = require("../queues/email.queue");
const { orderTemplate } = require("../emailTemplate/orderTemplate");
const { getGeneralConfig } = require("../integrations/config");

/**
 * The shopper's confirmation for a website order: an SMS to the order's phone
 * and, when one was given, an email with the order details. Both go through
 * the SMS and email queues (tenant-aware), so the workers do the sending and
 * a slow provider never holds up the checkout.
 *
 * Sent once per order: the job ids carry the order id, so a second call (a
 * repeated payment callback) adds nothing.
 *
 * Best effort: a queue or Redis failure is logged and never fails the order,
 * which is already placed when this runs.
 */

// The shopper typed these; they go into the email's HTML
const escapeHtml = (value) =>
  String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const smsText = (order, storeName, hotline) =>
  [
    `প্রিয় ${order.shippingInfo?.fullName || "গ্রাহক"},`,
    `আপনার অর্ডার #${order.invoiceId} গ্রহণ করা হয়েছে।`,
    `মোট: ৳ ${Number(order.finalAmount || 0).toLocaleString("en-US")}`,
    storeName ? `ধন্যবাদ, ${storeName}` : "ধন্যবাদ",
    hotline ? `হটলাইন: ${hotline}` : "",
  ]
    .filter(Boolean)
    .join("\n");

const emailHtml = (order, general) => {
  const info = order.shippingInfo || {};
  const shippingInfo = {
    fullName: escapeHtml(info.fullName),
    address: escapeHtml(info.address),
    city: escapeHtml(info.city),
    phone: escapeHtml(info.phone),
  };
  const items = (order.items || []).map((item) => ({
    ...item,
    variant: item.variant ? { variantName: escapeHtml(item.variant.variantName) } : null,
    product: item.product?.name ? { name: escapeHtml(item.product.name) } : item.product,
  }));
  const deliveryChargeAmount = Math.max(
    0,
    Number(order.finalAmount || 0) - Number(order.totalAmount || 0) + Number(order.discountAmount || 0),
  );
  const invoice = {
    invoiceId: order.invoiceId,
    totalAmount: order.totalAmount,
    discountAmount: order.discountAmount || 0,
    deliveryChargeAmount,
    finalAmount: order.finalAmount,
  };
  return orderTemplate(order, shippingInfo, invoice, items, general);
};

const enqueueOrderNotifications = async (order) => {
  try {
    const phone = order.shippingInfo?.phone?.trim();
    const email = order.shippingInfo?.email?.trim();
    if (!phone && !email) return;

    const [general, store] = await Promise.all([getGeneralConfig(), StoreInformation.findOne().lean()]);
    const storeName = store?.storeName || "";
    const hotline = general?.orderHotline || store?.phone || "";

    if (phone) {
      const message = smsText(order, storeName, hotline);
      // The SMS worker tracks delivery against an SmsLog, matching recipients
      // by index: the log comes first, then the job with its id
      const log = await SmsLog.create({
        type: "single",
        recipientType: "order",
        message,
        totalCount: 1,
        status: "queued",
        recipients: [{ phone, status: "pending" }],
      });
      const job = await smsQueue.add(
        "send-order-sms",
        { logId: log._id.toString(), message, recipients: [{ phone, index: 0 }] },
        { jobId: `order-sms-${order._id}` },
      );
      await SmsLog.updateOne({ _id: log._id }, { $set: { jobId: job.id } });
    }

    if (email) {
      await emailQueue.add(
        "send-order-email",
        {
          to: email,
          subject: `Order ${order.invoiceId}${storeName ? ` - ${storeName}` : ""}`,
          html: emailHtml(order, general),
        },
        { jobId: `order-email-${order._id}` },
      );
    }
  } catch (error) {
    console.error(`[Order] notifications for ${order?.invoiceId} not queued:`, error.message);
  }
};

module.exports = { enqueueOrderNotifications };
