const Discount = require("../models/discount.model");
const settings = require("../settings/settings.service");
const { getTenantId } = require("../tenancy/context");

/**
 * Catalogue discounts (Dashboard → Discount) as they apply right now.
 *
 * The sale form and the storefront both price with the same rule: a discount
 * applies only while it is active and today (in the store's timezone) falls
 * between its Valid From and Valid To dates, both days included. The dates
 * are saved date-only (midnight UTC), so they are compared as YYYY-MM-DD
 * calendar days rather than instants — otherwise the last valid day would
 * expire at 6 AM in Dhaka.
 *
 * Deactivating or expiring a discount leaves the product's and variant's
 * `discount` reference in place, so every reader has to apply this filter.
 */
const applicableDiscountPipeline = async () => {
  const tenantId = getTenantId();
  const timezone =
    (tenantId && (await settings.getSettings(tenantId))?.general?.timezone) ||
    "Asia/Dhaka";
  // en-CA formats as YYYY-MM-DD
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  const day = (field) => ({ $dateToString: { format: "%Y-%m-%d", date: field } });

  return [
    {
      $match: {
        isActive: true,
        $expr: {
          $and: [
            { $lte: [day("$discountValidFrom"), today] },
            { $gte: [day("$discountValidTo"), today] },
          ],
        },
      },
    },
  ];
};

/** The unit price after one discount: "tk" takes that many taka off, "percentance" a share. Never below 0. */
const discountedPrice = (discount, retailPrice) => {
  const retail = Number(retailPrice) || 0;
  const off =
    discount.discountType === "tk"
      ? Number(discount.discountValueByAmount) || 0
      : (retail * (Number(discount.discountValueByPercentance) || 0)) / 100;
  return Math.max(0, Math.round((retail - off) * 100) / 100);
};

/**
 * Price lookup for the store's applicable discounts. An item is priced by the
 * discount it references; with none (or one not applicable now) a running
 * "flat" (all products) discount still covers it, so a product added after
 * the flat discount was created is discounted too. Returns null when no
 * discount lowers the price.
 */
const discountPricer = (discounts) => {
  const byId = new Map(discounts.map((d) => [String(d._id), d]));
  // Newest first from the query: the latest flat discount wins
  const flat = discounts.find((d) => d.discountPlan === "flat");

  return ({ discountId, retailPrice }) => {
    const discount = (discountId && byId.get(String(discountId))) || flat;
    if (!discount) return null;
    const price = discountedPrice(discount, retailPrice);
    return price < (Number(retailPrice) || 0) ? price : null;
  };
};

/** The store's applicable discounts, newest first. One small query per request. */
const applicableDiscounts = async () =>
  Discount.aggregate([...(await applicableDiscountPipeline()), { $sort: { createdAt: -1 } }]);

module.exports = { applicableDiscountPipeline, applicableDiscounts, discountedPrice, discountPricer };
