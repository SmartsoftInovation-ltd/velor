const express = require("express");
const _ = express.Router();
const orderController = require("../../controller/order.controller");
const incompleteOrderController = require("../../controller/incompleteOrder.controller");
const posOrderController = require("../../controller/posOrder.controller");
const { authGuard } = require("../../middleware/authMiddleware");
const { authorize } = require("../../middleware/checkPermission.middleware");
const { requireCourierEnabled } = require("../../middleware/courierEnabled.middleware");

const webOrderNotification = require("../../controller/webOrderNotification.controller");

// The header bell: storefront orders no one has opened yet
_.route("/web-notifications").get(authGuard, authorize("order", "view"), webOrderNotification.list);
_.route("/web-notifications/seen-all").patch(authGuard, authorize("order", "view"), webOrderNotification.markAllSeen);
_.route("/web-notifications/:id/seen").patch(authGuard, authorize("order", "view"), webOrderNotification.markSeen);

// Checkouts shoppers left on the website without ordering
_.route("/incomplete-orders").get(authGuard, authorize("incomplete-order", "view"), incompleteOrderController.list);
_.route("/incomplete-orders/:id")
  .get(authGuard, authorize("incomplete-order", "view"), incompleteOrderController.getOne)
  .patch(authGuard, authorize("incomplete-order", "edit"), incompleteOrderController.update)
  .delete(authGuard, authorize("incomplete-order", "delete"), incompleteOrderController.remove);
_.route("/incomplete-orders/:id/convert").post(authGuard, authorize("incomplete-order", "edit"), incompleteOrderController.convert);

_.route("/createorder").post(authGuard, authorize("order", "add"), orderController.createOrder);

// Counter orders taken by staff. Lines come in the request (there is no shopper
// cart to read), but every amount is still priced from the database.
_.route("/pos").post(authGuard, authorize("order", "add"), posOrderController.createPosOrder);
_.route("/pos/quote").post(authGuard, authorize("order", "add"), posOrderController.quotePosOrder);
_.route("/allorders").get(authGuard, authorize("order", "view"), orderController.getAllOrders);
_.route("/single-order/:id").get(authGuard, authorize("order", "view"), orderController.getSingleOrder);
_.route("/order-update/:id").put(authGuard, authorize("order", "edit"), orderController.updateOrder);
_.route("/order-delete/:id").delete(authGuard, authorize("order", "delete"), orderController.deleteOrder);
_.route("/filterorderbydate").get(authGuard, authorize("order", "view"), orderController.filterOrderdatewise);
_.route("/track-order/:invoiceid").get(authGuard, authorize("order", "view"), orderController.trackOrder);
_.route("/delete-Order/:id").delete(authGuard, authorize("order", "delete"), orderController.deleteOrder);
_.route("/getallcourierpendingorder").get(requireCourierEnabled, authGuard, authorize("order", "view"), orderController.getAllPendingOrders);
_.route("/getorderbyid").get(authGuard, authorize("order", "view"), orderController.searchOrder);
_.route("/getorderstatus").get(authGuard, authorize("order", "view"), orderController.getOrderStatusCount);
_.route("/getordercountandamount").get(authGuard, authorize("order", "view"), orderController.getOrderCountAndAmount);
_.route("/datewiseordersummary").get(authGuard, authorize("order", "view"), orderController.getTodayOrderCountAndAmount);
_.route("/getcourierinfo").get(requireCourierEnabled, authGuard, authorize("order", "view"), orderController.getCourierInfo);
_.route("/couriersendedorders").get(requireCourierEnabled, authGuard, authorize("order", "view"), orderController.getDeliveryBoyOrders);

module.exports = _;
