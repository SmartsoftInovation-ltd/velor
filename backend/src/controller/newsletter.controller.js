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

const OBJECT_ID = /^[a-f0-9]{24}$/i;
const PAGE_SIZE = 20;
const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Dashboard list, newest first, paged. `?search=` matches part of the email. */
exports.list = asynchandeler(async (req, res) => {
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const search = typeof req.query.search === "string" ? req.query.search.trim().toLowerCase().slice(0, 254) : "";
  const filter = search ? { email: { $regex: escapeRegex(search) } } : {};

  const [items, total] = await Promise.all([
    NewsletterSubscriber.find(filter).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * PAGE_SIZE).limit(PAGE_SIZE).lean(),
    NewsletterSubscriber.countDocuments(filter),
  ]);

  return apiResponse.sendSuccess(res, statusCodes.OK, "Newsletter subscribers", {
    items,
    total,
    page,
    totalPages: Math.max(1, Math.ceil(total / PAGE_SIZE)),
  });
});

exports.remove = asynchandeler(async (req, res) => {
  if (!OBJECT_ID.test(req.params.id)) throw new customError("Invalid subscriber id", statusCodes.BAD_REQUEST);
  const subscriber = await NewsletterSubscriber.findById(req.params.id);
  if (!subscriber) throw new customError("Subscriber not found", statusCodes.NOT_FOUND);
  await subscriber.deleteOne();
  return apiResponse.sendSuccess(res, statusCodes.OK, "Subscriber deleted", null);
});
