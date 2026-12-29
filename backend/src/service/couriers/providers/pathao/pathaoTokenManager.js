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
// Issue-token 403 (account restricted) and 429 (rate limited) pause the credential briefly.
const RESTRICTED_PAUSE_MS = 10 * 60 * 1000;
const DEFAULT_LOCKOUT_SEC = 60;
const AUTH_FAILURE_STATUSES = new Set([400, 401, 422]);
const CACHE_WARNING = "[Courier:pathao] token-cache unavailable";
// Deletes the lock only while it still holds our owner id, in one atomic step.
const RELEASE_LOCK = "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) else return 0 end";

const AUTH_FAILED_MESSAGE =
  "Pathao refused the login. Check the client ID, client secret, login email and password in Courier Settings. " +
  "If you changed your Pathao password, enter the new one here.";

const authFailed = () => new customError(AUTH_FAILED_MESSAGE, 502, "COURIER_AUTH_FAILED");
const unavailable = () => new customError("Pathao could not issue a login token. Try again later.", 502, "COURIER_UNAVAILABLE");
const notConfigured = () => new customError("Pathao is not configured for this store", 422, "COURIER_NOT_CONFIGURED");
const accountRestricted = () => new customError("Pathao refused this account", 403, "COURIER_ACCOUNT_RESTRICTED");
function rateLimited(until) {
  const err = new customError("Pathao is limiting requests for this account. Try again later.", 503, "COURIER_RATE_LIMITED");
  err.data = { retryAt: new Date(until).toISOString() };
  return err;
}

const filled = (v) => typeof v === "string" && v !== "";
// Callers pass the tenant id as a string or a Mongoose ObjectId; keys always use its text.
const tenantText = (v) => (v == null ? "" : String(v));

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

// The pause scope: credHash plus sha256(clientSecret|password), first 16 hex chars. Holding the
// secret means only the failing credential is paused: another tenant typing the same client id
// and email with a wrong password cannot pause the real owner, and a new password starts clean.
// The client and the token manager both use this helper. The digest is never logged or thrown.
function pauseScope(ctx) {
  const creds = (ctx && ctx.credentials) || {};
  const digest = crypto.createHash("sha256").update(`${creds.clientSecret ?? ""}|${creds.password ?? ""}`).digest("hex").slice(0, 16);
  return `${credHash(ctx)}:${digest}`;
}

const tokenKey = (tenantId, hash) => `t:${tenantText(tenantId)}:courier:${PROVIDER}:token:${hash}`;
const lockKey = (tenantId, hash) => `t:${tenantText(tenantId)}:courier:${PROVIDER}:token-lock:${hash}`;

function isConfigured(ctx) {
  const c = ctx && ctx.credentials;
  return Boolean(filled(tenantText(ctx && ctx.tenantId)) && c && filled(c.clientId) && filled(c.clientSecret) && filled(c.username) && filled(c.password));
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
      // Real Redis does the check and the delete atomically; get-then-del is for clients without eval.
      if (typeof redis.eval === "function") await redis.eval(RELEASE_LOCK, 1, key, owner);
      else if ((await redis.get(key)) === owner) await redis.del(key);
    } catch {
      warnCache();
    }
  }

  async function authPaused(scope) {
    if (!pauseStore) return false;
    const pause = await pauseStore.getKeyPause(PROVIDER, scope);
    return Boolean(pause && pause.reason === "auth");
  }

  // While waiting on another worker: a pause it set ends the wait with the matching error.
  async function throwIfPaused(scope) {
    if (!pauseStore) return;
    const pause = await pauseStore.getKeyPause(PROVIDER, scope);
    if (!pause) return;
    if (pause.reason === "auth") throw authFailed();
    if (pause.reason === "lockout") throw rateLimited(pause.until);
    if (pause.reason === "restricted") throw accountRestricted();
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

  const codeOf = (r) => (r && !r.ok && r.error ? r.error.code : null);

  async function pause(scope, reason, until) {
    if (pauseStore) await pauseStore.setKeyPause(PROVIDER, scope, { reason, until });
  }

  async function pauseCredentials(ctx, hash, scope) {
    await pause(scope, "auth", now() + AUTH_PAUSE_MS);
    try {
      if (onAuthFailed) await onAuthFailed({ tenantId: ctx.tenantId, hash });
    } catch {
      // the alert is best effort; the caller still gets COURIER_AUTH_FAILED
    }
  }

  // Asks Pathao for a token (refresh grant first when we have one) and caches it.
  async function issueAndSave(ctx, hash, scope, key, entry) {
    if (await authPaused(scope)) throw authFailed();
    const base = { environment: ctx.environment, credentials: ctx.credentials };
    const passwordGrant = () => callIssue({ grant: "password", ...base });

    let r;
    try {
      if (entry && filled(entry.refreshToken)) {
        r = await callIssue({ grant: "refresh_token", ...base, refreshToken: entry.refreshToken });
        // Only a refused refresh falls back; a 403 or 429 is just as true for the password grant.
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
      await pauseCredentials(ctx, hash, scope);
      throw authFailed();
    }
    // 429: a lockout pause (Retry-After, else 60 s) so data calls stop before HTTP too.
    if (codeOf(r) === "COURIER_RATE_LIMITED") {
      const sec = Number(r.error.retryAfterSeconds);
      const until = now() + (Number.isFinite(sec) && sec > 0 ? sec : DEFAULT_LOCKOUT_SEC) * 1000;
      await pause(scope, "lockout", until);
      throw rateLimited(until);
    }
    // 403: the account is restricted, not the login wrong. A short pause, never the 30-day one.
    if (codeOf(r) === "COURIER_ACCOUNT_RESTRICTED") {
      await pause(scope, "restricted", now() + RESTRICTED_PAUSE_MS);
      throw accountRestricted();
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

  // Another worker holds the lock: poll the cache for up to 5 s for the token it saves. A pause
  // it sets (auth, 429 lockout, 403 restricted) ends the wait at once instead of after 5 s.
  async function waitForOther(scope, key, seen) {
    for (let waited = 0; waited < WAIT_TOTAL_MS; waited += WAIT_STEP_MS) {
      await sleep(WAIT_STEP_MS);
      const { entry } = await readEntry(key);
      if (fresh(entry) || (usable(entry) && entry.accessToken !== (seen && seen.accessToken))) return entry.accessToken;
      await throwIfPaused(scope);
    }
    await throwIfPaused(scope);
    const { entry } = await readEntry(key);
    if (usable(entry)) return entry.accessToken;
    throw unavailable();
  }

  async function obtain(ctx, hash, key, entry, redisDown) {
    const scope = pauseScope(ctx);
    if (redisDown) return issueAndSave(ctx, hash, scope, key, entry);
    const lKey = lockKey(ctx.tenantId, hash);
    const owner = await acquireLock(lKey);
    if (owner === false) return waitForOther(scope, key, entry);
    try {
      if (owner) {
        // Double check: a worker may have saved a token between our read and our lock.
        const latest = await readEntry(key);
        if (fresh(latest.entry)) return latest.entry.accessToken;
        entry = latest.entry || entry;
      }
      return await issueAndSave(ctx, hash, scope, key, entry);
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
    const flightKey = `${tenantText(ctx.tenantId)}\u0000${hash}`;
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

  // Settings save: the old credential's token and pause are no longer valid. Pass the old ctx
  // (credentials) to clear its scoped pause; the bare-hash key is cleared for pauses saved
  // before the pause scope held the secret digest.
  async function forget(tenantId, hash, oldCtx = null) {
    try {
      await redis.del(tokenKey(tenantId, hash));
    } catch {
      warnCache();
    }
    if (!pauseStore) return;
    await pauseStore.clearKeyPause(PROVIDER, hash);
    if (oldCtx && oldCtx.credentials) {
      let scope = null;
      try {
        scope = pauseScope(oldCtx);
      } catch {
        // incomplete credentials: nothing scoped was ever paused for them
      }
      if (scope) await pauseStore.clearKeyPause(PROVIDER, scope);
    }
  }

  // Token status for the settings screen: only the expiry, never a token. null on incomplete
  // credentials, a miss, a corrupt entry or a Redis error.
  async function peek(ctx) {
    if (!isConfigured(ctx)) return null;
    const { entry } = await readEntry(tokenKey(ctx.tenantId, credHash(ctx)));
    if (!entry || !Number.isFinite(entry.expiresAt)) return null;
    return { expiresAt: entry.expiresAt };
  }

  // The cached access and refresh token, only so the client can scrub them out of Pathao's error
  // text. [] on incomplete credentials, a miss, a corrupt entry or a Redis error. Never logged.
  async function secretsFor(ctx) {
    if (!isConfigured(ctx)) return [];
    const { entry } = await readEntry(tokenKey(ctx.tenantId, credHash(ctx)));
    if (!entry) return [];
    return [entry.accessToken, entry.refreshToken].filter(filled);
  }

  return { getAccessToken, invalidate, forget, peek, secretsFor };
}

module.exports = { credHash, pauseScope, createTokenManager };
