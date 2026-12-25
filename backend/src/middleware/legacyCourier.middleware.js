// The nine legacy courier routes (FR-MG-2, FR-MG-3): two Steadfast booking routes, the five
// /merchant routes and the two /courier-return routes. Every answer, success or error, names the
// route that replaces it; one env switch then turns them into 410s for every store.
// The legacy Steadfast webhook and the Pathao routes are not part of this.
const { customError } = require("../lib/CustomError");
const { statusCodes } = require("../constant/constant");

// Read per request, so the switch works in both directions without a restart
const legacyRetired = () => process.env.COURIER_LEGACY_RETIRED === "true";

const GONE_MESSAGE = "This screen was replaced by Steadfast shipping. Use Courier → Ready to ship.";

// Set for every store, ahead of auth and validation, so a 401, a 400 or a 404 carries it too
const deprecated = (successorPath) => (req, res, next) => {
  const base = process.env.BASE_URL || "/api/v1";
  res.set("Deprecation", "true");
  res.set("Link", `<${base}${successorPath}>; rel="successor-version"`);
  next();
};

const retireGate = (req, res, next) =>
  legacyRetired() ? next(new customError(GONE_MESSAGE, statusCodes.GONE, "LEGACY_RETIRED")) : next();

module.exports = { legacyRetired, deprecated, retireGate, GONE_MESSAGE };
