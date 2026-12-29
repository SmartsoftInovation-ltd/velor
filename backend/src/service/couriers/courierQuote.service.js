// PH1: the delivery charge for one booking, before it is booked (PFR-SH2). The courier's own
// price plan, cached per store for an hour: the same store, item, speed, weight and destination
// always cost the same, and staff change the COD amount far more often than any of those, so the
// COD amount is left out of the key and its fee is worked out after the cache.
const { createHash } = require("crypto");
const { customError } = require("../../lib/CustomError");
const { getCourierContext } = require("../../integrations/config");
const { getProvider } = require("./providers");
const integrationState = require("./courierIntegrationState.service");
const cacheUtil = require("../../utils/cache.util");
const { providerCtx } = require("./shipment.service");

const TTL_SECONDS = 3600;

const round2 = (n) => Math.round(Number(n) * 100) / 100;

const keyFor = (providerName, hash) => `courier:${providerName}:quote:${hash}`;

// Every input that changes the price, never the COD amount. The account key keeps two
// Pathao accounts of one store apart (a credential change starts a fresh cache).
const inputHash = (provider, ctx, body) => createHash("sha256")
  .update(JSON.stringify([
    provider.accountKey(ctx),
    body.storeId ?? ctx.storeId ?? null,
    body.itemType ?? null,
    body.deliverySpeed ?? null,
    typeof body.weightKg === "number" ? round2(body.weightKg) : null,
    body.cityId ?? null,
    body.zoneId ?? null,
  ]))
  .digest("hex")
  .slice(0, 32);

// A cache fault never stops a quote: the courier is asked directly. Fixed text only.
const cacheWarn = () => console.warn("[Courier:quote] cache unavailable");

const readCache = async (key) => {
  try {
    return await cacheUtil.getCache(key);
  } catch {
    cacheWarn();
    return null;
  }
};

const writeCache = async (key, value) => {
  try {
    await cacheUtil.setCache(key, value, TTL_SECONDS);
  } catch {
    cacheWarn();
  }
};

/**
 * quote(providerName, body) → { finalPrice, price, discount, promoDiscount, additionalCharge,
 * codPercentage, codEnabled, planId, codFeeEstimate, cachedAt }. codPercentage is a fraction
 * (0.01 = 1 %). Throws 422 ACTION_NOT_SUPPORTED for a courier without quotes, 422
 * COURIER_NOT_CONFIGURED, the store's account stop (502/503), the provider's 422 field errors
 * and 502 COURIER_UNAVAILABLE.
 */
const quote = async (providerName, body = {}) => {
  const provider = getProvider(providerName);
  if (!provider.capabilities().chargeQuote) {
    throw new customError(`${provider.label} has no charge quote`, 422, "ACTION_NOT_SUPPORTED");
  }
  const ctx = await getCourierContext(provider.name);
  await integrationState.assertCanCall(provider.name);

  const key = keyFor(provider.name, inputHash(provider, ctx, body));
  let cached = await readCache(key);
  if (!cached) {
    const plan = await provider.quoteCharge(
      // The same ctx as every other courier call: health bookkeeping and an API log row
      providerCtx(ctx),
      {
        storeId: body.storeId,
        itemType: body.itemType,
        deliverySpeed: body.deliverySpeed,
        weightKg: body.weightKg,
        destination: { cityId: body.cityId, zoneId: body.zoneId },
      },
    );
    cached = { ...plan, cachedAt: new Date().toISOString() };
    await writeCache(key, cached);
  }

  const codAmount = typeof body.codAmount === "number" ? body.codAmount : 0;
  const pct = cached.codPercentage;
  return {
    finalPrice: cached.finalPrice ?? null,
    price: cached.price ?? null,
    discount: cached.discount ?? null,
    promoDiscount: cached.promoDiscount ?? null,
    additionalCharge: cached.additionalCharge ?? null,
    codPercentage: pct ?? null,
    codEnabled: Boolean(cached.codEnabled),
    planId: cached.planId ?? null,
    codFeeEstimate: typeof pct === "number" ? round2(codAmount * pct) : null,
    cachedAt: cached.cachedAt,
  };
};

/**
 * The quote staff saw for this booking, read from the cache only (never a courier call, so
 * booking is never slowed or blocked by it): { finalPrice, codPercentage, planId, at } or null
 * when the courier has no quotes or nothing was quoted for these inputs within the hour. Stored
 * on the shipment as `quote`, beside the actual charge the courier reports (deliveryCharge).
 */
const cachedQuote = async (provider, ctx, input = {}) => {
  try {
    if (!provider.capabilities().chargeQuote) return null;
    const key = keyFor(provider.name, inputHash(provider, ctx, {
      storeId: input.storeId ?? undefined,
      itemType: input.itemType,
      deliverySpeed: input.deliverySpeed,
      weightKg: input.weightKg,
      cityId: input.destination?.cityId ?? undefined,
      zoneId: input.destination?.zoneId ?? undefined,
    }));
    const cached = await readCache(key);
    if (!cached || typeof cached.finalPrice !== "number") return null;
    return {
      finalPrice: cached.finalPrice,
      codPercentage: typeof cached.codPercentage === "number" ? cached.codPercentage : null,
      planId: typeof cached.planId === "number" ? cached.planId : null,
      at: cached.cachedAt ? new Date(cached.cachedAt) : new Date(),
    };
  } catch {
    cacheWarn();
    return null;
  }
};

module.exports = { quote, inputHash, cachedQuote, TTL_SECONDS };
