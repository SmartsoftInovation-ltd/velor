// Pathao access tokens (PTH-003, backend-design §3). One cached token per tenant AND credential
// hash, so switching account or environment can never reuse a wrong token. Refreshes when less
// than 24 h of the 5 days remain; a refused refresh falls back to the password grant once; if that
// is refused too the credentials are paused and COURIER_AUTH_FAILED is thrown. A Redis lock (plus
// an in-process promise) makes sure only one token request runs per credential at a time.
// Redis comes in injected and every Redis failure fails closed to "issue a token now": the cache
// must never block a booking. Token values never reach logs, thrown errors or error.data.

const crypto = require("crypto");
const { customError } = require("../../../../lib/CustomError");

const PROVIDER = "pathao";
const DEFAULT_EXPIRES_IN_SEC = 432000; // 5 days (S4)
const DEFAULT_REFRESH_BEFORE_MS = 24 * 60 * 60 * 1000;
const REFRESH_TOKEN_GRACE_MS = 30 * 24 * 60 * 60 * 1000; // cache TTL = expires_in + 30 d
const LOCK_TTL_MS = 10000;
const WAIT_TOTAL_MS = 5000;
const WAIT_STEP_MS = 100;
// "Until settings change": forget() clears it on save; the TTL is only a safety net.
const AUTH_PAUSE_MS = 30 * 24 * 60 * 60 * 1000;
const AUTH_FAILURE_STATUSES = new Set([400, 401, 422]);
const CACHE_WARNING = "[Courier:pathao] token-cache unavailable";

const AUTH_FAILED_MESSAGE =
  "Pathao refused the login. Check the client ID, client secret, login email and password in Courier Settings. " +
  "If you changed your Pathao password, enter the new one here.";

const authFailed = () => new customError(AUTH_FAILED_MESSAGE, 502, "COURIER_AUTH_FAILED");
const unavailable = () => new customError("Pathao could not issue a login token. Try again later.", 502, "COURIER_UNAVAILABLE");
const notConfigured = () => new customError("Pathao is not configured for this store", 422, "COURIER_NOT_CONFIGURED");

const filled = (v) => typeof v === "string" && v !== "";

// sha256(environment|clientId|username), first 16 hex chars. Secret and password are left out on
// purpose: changing them keeps the hash, and settings save calls forget() for the old keys.
function credHash(ctx) {
  const creds = (ctx && ctx.credentials) || {};
  if (!filled(creds.clientId) || !filled(creds.username)) {
    throw new Error("credHash needs credentials.clientId and username");
  }
  const environment = ctx.environment || "live";
  return crypto.createHash("sha256").update(`${environment}|${creds.clientId}|${creds.username}`).digest("hex").slice(0, 16);
}

const tokenKey = (tenantId, hash) => `t:${tenantId}:courier:${PROVIDER}:token:${hash}`;
const lockKey = (tenantId, hash) => `t:${tenantId}:courier:${PROVIDER}:token-lock:${hash}`;

function isConfigured(ctx) {
  const c = ctx && ctx.credentials;
  return Boolean(filled(ctx && ctx.tenantId) && c && filled(c.clientId) && filled(c.clientSecret) && filled(c.username) && filled(c.password));
}

function createTokenManager({
  redis,
  issue,
  pauseStore = null,
  now = () => Date.now(),
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  refreshBeforeMs = DEFAULT_REFRESH_BEFORE_MS,
  onAuthFailed = null,
} = {}) {
  if (typeof issue !== "function") throw new Error("createTokenManager needs an issue function");

  const inflight = new Map();
  let warned = false;
  const warnCache = () => {
    if (!warned) console.warn(CACHE_WARNING);
    warned = true;
  };

  // {entry, down}: entry is null on a miss or a corrupt value; down when Redis threw.
  async function readEntry(key) {
    let raw;
    try {
      raw = await redis.get(key);
    } catch {
      warnCache();
      return { entry: null, down: true };
    }
    try {
      const entry = raw ? JSON.parse(raw) : null;
      return { entry: entry && typeof entry === "object" ? entry : null, down: false };
    } catch {
      return { entry: null, down: false };
    }
  }

  const usable = (entry) => Boolean(entry && filled(entry.accessToken) && entry.expiresAt > now());
  const fresh = (entry) => usable(entry) && entry.expiresAt - now() > refreshBeforeMs;

  async function writeEntry(key, entry) {
    const ttl = Math.max(1, entry.expiresAt + REFRESH_TOKEN_GRACE_MS - now());
    try {
      await redis.set(key, JSON.stringify(entry), "PX", ttl);
    } catch {
      warnCache();
    }
  }

  // Returns the owner id when we hold the lock, false when someone else does, null when Redis is down.
  async function acquireLock(key) {
    const owner = crypto.randomBytes(8).toString("hex");
    try {
      return (await redis.set(key, owner, "NX", "PX", LOCK_TTL_MS)) === "OK" ? owner : false;
    } catch {
      warnCache();
      return null;
    }
  }

  async function releaseLock(key, owner) {
    try {
      // Only our own lock: if it expired and another worker took it, leave theirs alone.
      if ((await redis.get(key)) === owner) await redis.del(key);
    } catch {
      warnCache();
    }
  }

  async function authPaused(hash) {
    if (!pauseStore) return false;
    const pause = await pauseStore.getKeyPause(PROVIDER, hash);
    return Boolean(pause && pause.reason === "auth");
  }

  async function callIssue(args) {
    try {
      return await issue(args);
    } catch (err) {
      // A coded error from the client (e.g. COURIER_NOT_CONFIGURED) passes through; anything else
      // (network, programming) becomes a fixed message so nothing it carried can leak.
      if (err && filled(err.code) && err.statusCode) throw err;
      throw unavailable();
    }
  }

  const succeeded = (r) => Boolean(r && r.ok && r.data && filled(r.data.access_token));
  // COURIER_TOKEN_FAILED is internal: a refused grant (400/401/422). A 200 without a token is not a refusal.
  const refused = (r) => Boolean(r && !r.ok && r.error && r.error.code === "COURIER_TOKEN_FAILED" && AUTH_FAILURE_STATUSES.has(r.httpStatus));

  async function pauseCredentials(ctx, hash) {
    if (pauseStore) await pauseStore.setKeyPause(PROVIDER, hash, { reason: "auth", until: now() + AUTH_PAUSE_MS });
    try {
      if (onAuthFailed) await onAuthFailed({ tenantId: ctx.tenantId, hash });
    } catch {
      // the alert is best effort; the caller still gets COURIER_AUTH_FAILED
    }
  }

  // Asks Pathao for a token (refresh grant first when we have one) and caches it.
  async function issueAndSave(ctx, hash, key, entry) {
    if (await authPaused(hash)) throw authFailed();
    const base = { environment: ctx.environment, credentials: ctx.credentials };
    const passwordGrant = () => callIssue({ grant: "password", ...base });

    let r;
    try {
      if (entry && filled(entry.refreshToken)) {
        r = await callIssue({ grant: "refresh_token", ...base, refreshToken: entry.refreshToken });
        if (refused(r)) r = await passwordGrant();
      } else {
        r = await passwordGrant();
      }
    } catch (err) {
      // Pathao unreachable during an early refresh or re-login: the current token still works.
      if (usable(entry)) return entry.accessToken;
      throw err;
    }

    if (refused(r)) {
      await pauseCredentials(ctx, hash);
      throw authFailed();
    }
    // Transient failure (5xx, 200 without a token) on either grant: keep a token that still works.
    if (!succeeded(r)) {
      if (usable(entry)) return entry.accessToken;
      throw unavailable();
    }

    const expiresIn = Number(r.data.expires_in);
    const at = now();
    const saved = {
      accessToken: r.data.access_token,
      refreshToken: filled(r.data.refresh_token) ? r.data.refresh_token : (entry && entry.refreshToken) || null,
      expiresAt: at + (Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : DEFAULT_EXPIRES_IN_SEC) * 1000,
      issuedAt: at,
    };
    await writeEntry(key, saved);
    return saved.accessToken;
  }

  // Another worker holds the lock: poll the cache for up to 5 s for the token it saves.
  async function waitForOther(hash, key, seen) {
    for (let waited = 0; waited < WAIT_TOTAL_MS; waited += WAIT_STEP_MS) {
      await sleep(WAIT_STEP_MS);
      const { entry } = await readEntry(key);
      if (fresh(entry) || (usable(entry) && entry.accessToken !== (seen && seen.accessToken))) return entry.accessToken;
    }
    if (await authPaused(hash)) throw authFailed();
    const { entry } = await readEntry(key);
    if (usable(entry)) return entry.accessToken;
    throw unavailable();
  }

  async function obtain(ctx, hash, key, entry, redisDown) {
    if (redisDown) return issueAndSave(ctx, hash, key, entry);
    const lKey = lockKey(ctx.tenantId, hash);
    const owner = await acquireLock(lKey);
    if (owner === false) return waitForOther(hash, key, entry);
    try {
      if (owner) {
        // Double check: a worker may have saved a token between our read and our lock.
        const latest = await readEntry(key);
        if (fresh(latest.entry)) return latest.entry.accessToken;
        entry = latest.entry || entry;
      }
      return await issueAndSave(ctx, hash, key, entry);
    } finally {
      if (owner) await releaseLock(lKey, owner);
    }
  }

  async function getAccessToken(ctx) {
    if (!isConfigured(ctx)) throw notConfigured();
    const hash = credHash(ctx);
    const key = tokenKey(ctx.tenantId, hash);
    const { entry, down } = await readEntry(key);
    if (fresh(entry)) return entry.accessToken;

    // In-process single flight: concurrent callers of this manager share one request.
    const flightKey = `${ctx.tenantId}\u0000${hash}`;
    if (!inflight.has(flightKey)) {
      const flight = obtain(ctx, hash, key, entry, down).finally(() => inflight.delete(flightKey));
      inflight.set(flightKey, flight);
    }
    return inflight.get(flightKey);
  }

  // After a 401 on a data call: drop the access token, keep the refresh token for the next call.
  async function invalidate(ctx) {
    let key;
    try {
      key = tokenKey(ctx.tenantId, credHash(ctx));
    } catch {
      return;
    }
    const { entry } = await readEntry(key);
    if (!entry || !filled(entry.accessToken)) return;
    await writeEntry(key, { ...entry, accessToken: null });
  }

  // Settings save: the old credential's token and pause are no longer valid.
  async function forget(tenantId, hash) {
    try {
      await redis.del(tokenKey(tenantId, hash));
    } catch {
      warnCache();
    }
    if (pauseStore) await pauseStore.clearKeyPause(PROVIDER, hash);
  }

  return { getAccessToken, invalidate, forget };
}

module.exports = { credHash, createTokenManager };
