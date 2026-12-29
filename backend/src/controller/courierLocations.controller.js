const { asynchandeler } = require("../lib/asyncHandeler");
const { apiResponse } = require("../utils/apiResponse");
const { customError } = require("../lib/CustomError");
const { statusCodes } = require("../constant/constant");
const { getProvider } = require("../service/couriers/providers");
const { getCourierContext } = require("../integrations/config");

// One handler per level. The lists are platform reference data cached by the provider (7 days,
// no tenant data in the key); this only checks the provider can look locations up and builds the
// store's context, which fails with 422 COURIER_NOT_CONFIGURED before any upstream call.
const lookup = (level, idParam) =>
  asynchandeler(async (req, res) => {
    const provider = getProvider(req.params.provider);
    if (!provider.capabilities().locations) {
      throw new customError(`Locations are not supported by ${req.params.provider}`, 422, "ACTION_NOT_SUPPORTED");
    }
    const ctx = await getCourierContext(req.params.provider);
    const parentId = idParam ? Number(req.params[idParam]) : undefined;
    const items = await provider.lookupLocations(ctx, level, parentId);
    return apiResponse.sendSuccess(res, statusCodes.OK, "Courier locations", { items });
  });

exports.listCities = lookup("city");
exports.listZones = lookup("zone", "cityId");
exports.listAreas = lookup("area", "zoneId");
