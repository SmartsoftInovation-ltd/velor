const { getCache, setCache } = require("../../utils/cache.util");

const STORES_TTL_SECONDS = 600;

// The seller's pickup stores at the courier, for the store picker. Cached per courier account
// (the key holds the account hash, never a credential) so opening the picker twice in a row asks
// the courier once. A cache fault never fails the call: it falls back to a direct fetch.
const listStores = async (provider, ctx) => {
  const account = typeof provider.accountKey === "function" ? provider.accountKey(ctx) : null;
  const key = account ? `courier:${provider.name}:stores:${account}` : null;
  let warned = false;
  const cacheUnavailable = () => {
    if (!warned) console.warn("[Courier:stores] cache unavailable");
    warned = true;
  };

  if (key) {
    try {
      const hit = await getCache(key);
      if (hit && Array.isArray(hit.stores)) return hit;
    } catch {
      cacheUnavailable();
    }
  }

  const fresh = { stores: await provider.listStores(ctx), cachedAt: new Date().toISOString() };
  if (key) {
    try {
      await setCache(key, fresh, STORES_TTL_SECONDS);
    } catch {
      cacheUnavailable();
    }
  }
  return fresh;
};

module.exports = { listStores, STORES_TTL_SECONDS };
