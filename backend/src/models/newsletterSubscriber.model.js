const mongoose = require("mongoose");
const { tenantPlugin } = require("../tenancy/tenantPlugin");

/**
 * An email address a shopper left in the storefront footer's Subscribe box.
 * One row per address per store.
 */
const newsletterSubscriberSchema = new mongoose.Schema(
  {
    email: { type: String, required: true, trim: true, lowercase: true, maxlength: 254 },
  },
  { timestamps: true },
);

newsletterSubscriberSchema.index({ tenantId: 1, email: 1 }, { unique: true });

newsletterSubscriberSchema.plugin(tenantPlugin);
module.exports =
  mongoose.models.NewsletterSubscriber || mongoose.model("NewsletterSubscriber", newsletterSubscriberSchema);
