const mongoose = require("mongoose");
const { tenantPlugin } = require("../tenancy/tenantPlugin");

const reviewSchema = new mongoose.Schema(
  {
    product: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Product",
      required: true,
      index: true,
    },
    variant: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Variant",
      required: false,
    },
    reviewer: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    rating: {
      type: Number,
      required: true,
      min: 1,
      max: 5,
    },
    // The name the shopper chose to show; their account name when left blank
    authorName: { type: String, trim: true, maxlength: 60 },
    title: { type: String, trim: true, maxlength: 120 },
    comment: {
      type: String,
      required: false,
      trim: true,
    },
  },
  { timestamps: true },
);

// One review per shopper per product: posting again edits theirs
reviewSchema.index({ product: 1, reviewer: 1 }, { unique: true });
reviewSchema.index({ product: 1, createdAt: -1 });

reviewSchema.plugin(tenantPlugin);
const Review = mongoose.models.Review || mongoose.model("Review", reviewSchema);
module.exports = Review;
