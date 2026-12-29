const express = require("express");
const _ = express.Router();
// COURIER_ENABLED kill switch: every route below answers 404 while courier is off
_.use(require("../../middleware/courierEnabled.middleware").requireCourierEnabled);
const controller = require("../../controller/courierLocations.controller");
const { authGuard } = require("../../middleware/authMiddleware");
const { authorize } = require("../../middleware/checkPermission.middleware");
const validate = require("../../middleware/validate");
const { citiesParams, zonesParams, areasParams } = require("../../validation/courierLocations.validation");

// PL1-PL3: city, zone and area lists of a courier that supports locations (Pathao)
_.route("/:provider/cities").get(authGuard, authorize("courier-delivery", "view"), validate(citiesParams, "params"), controller.listCities);
_.route("/:provider/cities/:cityId/zones").get(authGuard, authorize("courier-delivery", "view"), validate(zonesParams, "params"), controller.listZones);
_.route("/:provider/zones/:zoneId/areas").get(authGuard, authorize("courier-delivery", "view"), validate(areasParams, "params"), controller.listAreas);

module.exports = _;
