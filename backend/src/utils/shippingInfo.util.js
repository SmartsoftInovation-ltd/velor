const { customError } = require("../lib/CustomError");
const { statusCodes } = require("../constant/constant");

// The address fields an order keeps, with the longest each may be
const SHIPPING_FIELDS = { fullName: 120, phone: 20, email: 120, address: 300, city: 60, postalCode: 12, note: 300 };

// A phone number as typed: digits, with spaces, dashes or a leading +
const PHONE = /^\+?[\d\s-]{6,20}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Trimmed and capped; anything else is dropped, and so is an empty field
const cleanShipping = (input) =>
  Object.fromEntries(
    Object.entries(SHIPPING_FIELDS)
      .map(([key, max]) => [key, typeof input?.[key] === "string" ? input[key].trim().slice(0, max) : ""])
      .filter(([, value]) => value),
  );

/**
 * Staff editing a placed or started checkout's details from the dashboard.
 * Only the fields sent change (an empty one clears it); `fields` limits which
 * ones the record has. The phone stays required and well formed; an email,
 * when given, must look like one.
 */
const editShipping = (current, input, fields = Object.keys(SHIPPING_FIELDS)) => {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new customError("Shipping information is required", statusCodes.BAD_REQUEST);
  }
  const next = { ...(current || {}) };
  for (const key of fields) {
    if (!Object.prototype.hasOwnProperty.call(input, key)) continue;
    const value = input[key];
    if (value !== null && value !== undefined && typeof value !== "string") {
      throw new customError(`${key} must be text`, statusCodes.BAD_REQUEST);
    }
    next[key] = (value || "").trim().slice(0, SHIPPING_FIELDS[key]);
  }
  if (!next.phone || !PHONE.test(next.phone)) {
    throw new customError("A valid phone number is required", statusCodes.BAD_REQUEST);
  }
  if (next.email && !EMAIL.test(next.email)) {
    throw new customError("Enter a valid email address", statusCodes.BAD_REQUEST);
  }
  return next;
};

module.exports = { SHIPPING_FIELDS, PHONE, cleanShipping, editShipping };
