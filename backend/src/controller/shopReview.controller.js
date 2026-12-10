const mongoose = require("mongoose");
const Product = require("../models/product.model");
const Review = require("../models/review.model");
const { customError } = require("../lib/CustomError");
const { asynchandeler } = require("../lib/asyncHandeler");
const { apiResponse } = require("../utils/apiResponse");
const { statusCodes } = require("../constant/constant");
const { bumpNsVersion } = require("../utils/cache.util");
const { getTenantId } = require("../tenancy/context");

/**
 * Storefront product reviews.
 *
 * A signed-in shopper posts one review per product; posting again edits it.
 * Reviews publish at once: the store has no moderation queue. The product's
 * `rating` and `reviewCount` are recomputed on every write so the catalogue
 * endpoints (and their cache) carry them without a join.
 */

const LIMITS = { name: 60, title: 120, body: 2000 };
const LIST_SIZE = 50;

const text = (value) => (typeof value === "string" ? value.trim() : "");

const activeProduct = async (slug) => {
  if (!getTenantId()) {
    throw new customError("No store named for this request", statusCodes.BAD_REQUEST, "TENANT_CONTEXT_REQUIRED");
  }
  const product = await Product.findOne({ slug: String(slug || "").toLowerCase(), isActive: { $ne: false } })
    .select("_id")
    .lean();
  if (!product) throw new customError("Product not found", statusCodes.NOT_FOUND);
  return product;
};

const toPublic = (r) => ({
  _id: r._id,
  author: r.authorName || r.reviewer?.name || "Customer",
  rating: r.rating,
  title: r.title || "",
  body: r.comment || "",
  createdAt: r.createdAt,
});

// Average to one decimal, as the cards show it
const refreshProductRating = async (productId) => {
  const [stats] = await Review.aggregate([
    { $match: { product: new mongoose.Types.ObjectId(String(productId)) } },
    { $group: { _id: null, avg: { $avg: "$rating" }, count: { $sum: 1 } } },
  ]);
  await Product.updateOne(
    { _id: productId },
    { $set: { rating: stats ? Math.round(stats.avg * 10) / 10 : 0, reviewCount: stats?.count ?? 0 } },
  );
  // The storefront list and product responses are cached in this namespace
  await bumpNsVersion("product");
};

// GET /shop/products/:slug/reviews: newest first
exports.list = asynchandeler(async (req, res) => {
  const product = await activeProduct(req.params.slug);
  const reviews = await Review.find({ product: product._id })
    .sort({ createdAt: -1 })
    .limit(LIST_SIZE)
    .populate("reviewer", "name")
    .lean();
  return apiResponse.sendSuccess(res, statusCodes.OK, "Reviews", { reviews: reviews.map(toPublic) });
});

// POST /shop/products/:slug/reviews (signed-in shopper): { rating, name?, title?, body? }
exports.create = asynchandeler(async (req, res) => {
  const rating = Number(req.body?.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    throw new customError("Choose a rating from 1 to 5 stars", statusCodes.BAD_REQUEST);
  }
  const input = { name: text(req.body?.name), title: text(req.body?.title), body: text(req.body?.body) };
  for (const [field, max] of Object.entries(LIMITS)) {
    if (input[field].length > max) {
      throw new customError(`${field[0].toUpperCase()}${field.slice(1)} must be ${max} characters or fewer`, statusCodes.BAD_REQUEST);
    }
  }

  const product = await activeProduct(req.params.slug);
  const review = await Review.findOneAndUpdate(
    { product: product._id, reviewer: req.user._id },
    { $set: { rating, authorName: input.name || req.user.name, title: input.title, comment: input.body } },
    { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true },
  ).lean();
  await refreshProductRating(product._id);

  return apiResponse.sendSuccess(res, statusCodes.CREATED, "Thanks! Your review is posted.", { review: toPublic(review) });
});
