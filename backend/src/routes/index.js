const express = require("express");
const _ = express.Router();
const { customError } = require("../lib/CustomError");
const categoryRoutes = require("./api/Category.api");
const subcategoryRoutes = require("./api/subCategory.api");
const brandRoutes = require("./api/brand.api");
const productRoutes = require("./api/product.api");
const variantRoutes = require("./api/variant.api");
const discountRoutes = require("./api/discount.api");
const roleRoutes = require("./api/role.api");
const userRoutes = require("./api/user.api");
const permissionRoutes = require("./api/permisson.api");
const cupuonRoutes = require("./api/coupon.api");
const cartRoutes = require("./api/cart.api");
const wishListRoutes = require("./api/wishList.api");
const deliveryChargeRoutes = require("./api/deliveryCharge.api");
const orderRoutes = require("./api/order.api");
const orderSourceRoutes = require("./api/orderSource.api");
const paymentRoutes = require("./api/payment.api");
const smsRoutes = require("./api/sms.api");
const legacyGone = require("./api/legacyGone.api");
const courierRoutes = require("./api/courier.api");
const stockAdjustRoutes = require("./api/stockAdjust.api");
const purchaseRoutes = require("./api/purchase.api");
const sizeChartRoutes = require("./api/sizeChart.api");

// All routes
_.use("/platform", require("./platform"));
_.use("/hooks", require("./api/hooks.api"));

// Everything below is tenant business data: open the store's context when the
// request names it (x-tenant header)
_.use(require("../middleware/requestTenant.middleware").resolveRequestTenant);
_.use("/auth", userRoutes);
// Storefront customer accounts; the store comes from the hostname, not the body
_.use("/shop", require("./api/shop.api"));
// Storefront live chat, read by staff from the dashboard
_.use("/chat", require("./api/chat.api"));
_.use(categoryRoutes);
_.use(subcategoryRoutes);
_.use(brandRoutes);
_.use("/product", productRoutes);
_.use(variantRoutes);
_.use(discountRoutes);
_.use(roleRoutes);
_.use("/permission", permissionRoutes);
_.use("/coupon", cupuonRoutes);
_.use("/cart", cartRoutes);
_.use("/wishList", wishListRoutes);
_.use("/delivery-charge", deliveryChargeRoutes);
_.use("/order", orderRoutes);
_.use("/order-source", orderSourceRoutes);
_.use("/payment", paymentRoutes);
_.use("/sms", smsRoutes);
// Removed Steadfast, Merchant and legacy return routes answer 410 for one release
_.use(legacyGone);
_.use("/courier", courierRoutes);
_.use("/shipments", require("./api/shipment.api"));
_.use("/stock", stockAdjustRoutes);
_.use("/purchase", purchaseRoutes);
_.use("/purchase-return", require("./api/purchase-return.api"));
_.use("/sizechart", sizeChartRoutes);
_.use("/sales-return", require("./api/salesReturn.api"));
_.use("/byretrun-Sale", require("./api/byretrunSale.api"));
_.use("/transaction-category", require("./api/transitionCategory.api"));
_.use("/account", require("./api/account.api"));
_.use("/transaction", require("./api/createTransaction.api"));
_.use("/moneytransfer", require("./api/moneyTransfer.api"));
_.use("/fundhandover", require("./api/fundhandover.api"));
_.use("/siteinformation", require("./api/siteinformation.api"));
_.use("/storeinformation", require("./api/storeinformation.api"));
_.use("/invoice", require("./api/invoice.api"));
_.use("/userpermission", require("./api/userpermission.api"));
_.use("/banner", require("./api/banner.api"));
_.use("/limited-offer", require("./api/limitedOffer.api"));
_.use("/flash-sale", require("./api/flashSale.api"));
_.use("/outletinformation", require("./api/outletinformation.api"));
_.use("/contact-messages", require("./api/contactmessage.api"));
_.use("/newsletter-subscribers", require("./api/newsletterSubscriber.api"));
_.use("/discount-banner", require("./api/discountbanner.api"));
_.use("/courier-finance", require("./api/courierFinance.api"));
_.use("/courier-locations", require("./api/courierLocations.api"));
_.use("/employee", require("./api/employee.api"));
_.use("/supplier", require("./api/supplier.api"));
_.use("/customer", require("./api/customer.api"));
_.use("/sales", require("./api/sales.api"));
_.use("/audit", require("./api/audit.api"));
_.use("/dashboard", require("./api/dashboard.api"));
_.use("/report", require("./api/report.api"));
_.route("*").all(() => {
  throw new customError("Route not found", 404);
});
module.exports = _;
