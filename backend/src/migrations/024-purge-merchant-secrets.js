const Merchant = require("../models/marchant.model");
const { runForTenant, getTenantId } = require("../tenancy/context");

const DOWN = "Not reversible by design: Steadfast Merchant secrets were removed (database-design §7). Restore from the pre-migration backup if needed.";

// Raw driver write: the schema requires merchantSecret, and a pipeline update ($concat of the
// document's own _id) keeps merchantID unique without the real key. Pathao never matches.
const purge = async ({ now = new Date() } = {}) => {
  const tenantId = getTenantId();
  // Never purge across tenants: the filter below must always carry one
  if (!tenantId) throw new Error("024-purge-merchant-secrets must run inside a tenant");
  const result = await Merchant.collection.updateMany(
    { tenantId, serviceProvider: { $regex: /^steadfast$/i }, purgedAt: { $exists: false } },
    [
      { $set: { merchantID: { $concat: ["purged-", { $toString: "$_id" }] }, isActive: false, purgedAt: now } },
      { $unset: ["merchantSecret", "webhookSecret", "access_token", "refresh_token", "token_expiry"] },
    ],
  );
  return { matched: result.matchedCount, purged: result.modifiedCount, down: DOWN };
};

module.exports = {
  name: "024-purge-merchant-secrets",
  irreversible: true,
  purge,
  up: async ({ tenant, now = new Date() }) => runForTenant(tenant._id, () => purge({ now })),
};
