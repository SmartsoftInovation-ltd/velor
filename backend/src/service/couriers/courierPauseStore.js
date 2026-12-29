// Remembers, in Redis, that a courier API key is locked out (429) or that the
// whole provider is suspended. Keys are platform-prefixed (not tenant data) and
// use a hash of the API key, so the raw key never reaches Redis or the logs.
// Redis trouble must never break a booking, so every method fails open.

const crypto = require("crypto");

const WARN = "[Courier:pause] redis unavailable";

function keyFingerprint(apiKey) {
  if (typeof apiKey !== "string" || apiKey === "") {
    throw new Error("keyFingerprint needs a non-empty API key");
  }
  return crypto.createHash("sha256").update(apiKey).digest("hex").slice(0, 16);
}

// `now` is injectable so the client and the store share one clock; TTL and the
// expiry check would otherwise disagree whenever the client's clock is faked.
function createPauseStore({ redis, now = () => Date.now() } = {}) {
  // Resolved on first use: requiring redis.config opens a connection.
  const client = () => redis || require("../../config/redis.config").cache;
  const pauseKey = (provider, keyHash) => `p:courier:${provider}:pause:${keyHash}`;
  const suspendedKey = (provider) => `p:courier:${provider}:suspended`;

  async function safeGet(key) {
    try {
      return await client().get(key);
    } catch {
      console.warn(WARN);
      return null;
    }
  }

  async function safeRun(fn) {
    try {
      await fn(client());
    } catch {
      console.warn(WARN);
    }
  }

  function parse(raw) {
    try {
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  return {
    async getKeyPause(provider, keyHash) {
      const data = parse(await safeGet(pauseKey(provider, keyHash)));
      if (!data) return null;
      const until = new Date(data.until);
      if (!(until.getTime() > now())) return null;
      return { reason: data.reason, until };
    },

    setKeyPause(provider, keyHash, { reason, until }) {
      const seconds = Math.max(1, Math.ceil((new Date(until).getTime() - now()) / 1000));
      const value = JSON.stringify({ reason, until: new Date(until).toISOString() });
      return safeRun((r) => r.set(pauseKey(provider, keyHash), value, "EX", seconds));
    },

    clearKeyPause(provider, keyHash) {
      return safeRun((r) => r.del(pauseKey(provider, keyHash)));
    },

    async getProviderSuspension(provider) {
      const data = parse(await safeGet(suspendedKey(provider)));
      if (!data) return null;
      return { message: data.message, at: new Date(data.at) };
    },

    // No TTL: the probe job clears it once the provider answers again.
    setProviderSuspension(provider, { message, at }) {
      const value = JSON.stringify({ message, at: new Date(at).toISOString() });
      return safeRun((r) => r.set(suspendedKey(provider), value));
    },

    clearProviderSuspension(provider) {
      return safeRun((r) => r.del(suspendedKey(provider)));
    },
  };
}

module.exports = { keyFingerprint, createPauseStore };
