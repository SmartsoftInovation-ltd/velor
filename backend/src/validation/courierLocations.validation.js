// Path params of the location lookups (PL1-PL3). Ids are Pathao's positive integers.
const joi = require("joi");

const id = joi.string().pattern(/^[1-9]\d{0,9}$/).required().messages({ "string.pattern.base": "Invalid id" });
const provider = joi.string().pattern(/^[a-z]{2,20}$/).required();

const citiesParams = joi.object({ provider });
const zonesParams = joi.object({ provider, cityId: id });
const areasParams = joi.object({ provider, zoneId: id });

module.exports = { citiesParams, zonesParams, areasParams };
