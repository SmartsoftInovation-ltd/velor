const NewsletterSubscriber = require("../models/newsletterSubscriber.model");
const { customError } = require("../lib/CustomError");
const { asynchandeler } = require("../lib/asyncHandeler");
const { apiResponse } = require("../utils/apiResponse");
const { statusCodes } = require("../constant/constant");

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * POST /shop/subscribe — public. The store comes from the domain, never the body.
 * Subscribing twice is not an error: the shopper is told they are already on the list.
 */
exports.subscribe = asynchandeler(async (req, res) => {
  const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
  if (!email) throw new customError("Please enter your email", statusCodes.BAD_REQUEST);
  if (email.length > 254 || !EMAIL.test(email)) {
    throw new customError("Please enter a valid email address", statusCodes.BAD_REQUEST);
  }

  try {
    await NewsletterSubscriber.create({ email });
  } catch (error) {
    if (error?.code !== 11000) throw error;
    return apiResponse.sendSuccess(res, statusCodes.OK, "Already subscribed", { alreadySubscribed: true });
  }
  return apiResponse.sendSuccess(res, statusCodes.CREATED, "Subscribed", { alreadySubscribed: false });
});
