const express = require("express");
const { authGuard } = require("../../middleware/authMiddleware");
const { authorize } = require("../../middleware/checkPermission.middleware");
const newsletterController = require("../../controller/newsletter.controller");

/**
 * The dashboard's list of storefront footer newsletter sign-ups. Gated by the
 * Website Settings permission ("site-information"), like the rest of that menu.
 */
const _ = express.Router();

_.get("/", authGuard, authorize("site-information", "view"), newsletterController.list);
_.delete("/:id", authGuard, authorize("site-information", "delete"), newsletterController.remove);

module.exports = _;
