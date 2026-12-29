const crypto = require("crypto");
const rateLimit = require("express-rate-limit");
const { MemoryStore, ipKeyGenerator } = rateLimit;
const { statusCodes } = require("../constant/constant");
const { getTenantId } = require("../tenancy/context");
const { trustsHostHeader } = require("./requestTenant.middleware");
const { normalizeHost } = require("../models/platform/tenantDomain.model");
const { RedisRateStore, withTimeout, isReady } = require("./redisRateStore");

// Brute-force protection for the authentication endpoints.
//
// Passwords here have a 4-character minimum, so an unthrottled login endpoint
// is guessable in a very small number of attempts. These limiters are the only
// thing standing between that policy and an online brute-force, so they are
// deliberately tighter than the global app limiter.
//
// Counting is per IP + per account identifier, so one attacker hammering many
// accounts from a single IP is stopped, and a shared-NAT office does not lock
// itself out because one colleague mistyped a password.

const clientIp = (req) => req.ip || req.socket?.remoteAddress || "unknown";

// The account being targeted, normalized the same way login does before it
// queries. Falls back to a constant so a body-less request still gets counted.
const accountKey = (req) => {
  const email = req.body?.email?.trim?.().toLowerCase();
  const phone = req.body?.phone?.trim?.();
  return email || phone || "no-identifier";
};

// Each limiter gets its own store, kept here so tests can clear them all
const stores = [];
const newStore = () => {
  const store = new MemoryStore();
  stores.push(store);
  return store;
};

const tooMany = (message) => (req, res, next, options) => {
  res.status(options.statusCode).json({
    statusCode: options.statusCode,
    message,
  });
};

// Failed sign-ins only. `skipSuccessfulRequests` means a legitimate user who
// signs in correctly never burns quota, so the limit is only ever reached by a
// run of wrong passwords.
const loginLimiter = rateLimit({
  store: newStore(),
  windowMs: 15 * 60 * 1000, // 15 minutes
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  statusCode: statusCodes.TOO_MANY_REQUESTS,
  keyGenerator: (req) => `login:${clientIp(req)}:${req.body?.workspace || "-"}:${accountKey(req)}`,
  handler: tooMany(
    "Too many failed sign-in attempts. Please try again in 15 minutes.",
  ),
});

// Password reset (SMS code) and email verification both send a message and mint
// a token, so they are rate limited on success too — otherwise the endpoint is
// an SMS/email bomb and a token-generation oracle.
const passwordResetLimiter = rateLimit({
  store: newStore(),
  windowMs: 60 * 60 * 1000, // 1 hour
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
  statusCode: statusCodes.TOO_MANY_REQUESTS,
  keyGenerator: (req) => `reset:${clientIp(req)}:${accountKey(req)}`,
  handler: tooMany(
    "Too many password reset requests. Please try again in an hour.",
  ),
});

// Submitting a reset code. Each code also burns after a few wrong guesses
// (user.controller), this caps guessing across codes and accounts per IP.
const resetSubmitLimiter = rateLimit({
  store: newStore(),
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  statusCode: statusCodes.TOO_MANY_REQUESTS,
  keyGenerator: (req) => `reset-submit:${clientIp(req)}`,
  handler: tooMany("Too many attempts. Please try again in 15 minutes."),
});

// Storefront code checks (verify and reset). Every shopper reaches the API
// through the one storefront server, so counting by IP alone would let one
// shopper's typos lock out everyone; this counts per IP and phone instead.
// Each code also dies after a few wrong guesses on its own.
const shopResetSubmitLimiter = rateLimit({
  store: newStore(),
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  statusCode: statusCodes.TOO_MANY_REQUESTS,
  keyGenerator: (req) => `shop-reset-submit:${clientIp(req)}:${accountKey(req)}`,
  handler: tooMany("Too many attempts. Please try again in 15 minutes."),
});

// Self-serve registration, per IP. Stops automated account creation without
// getting in the way of a real person signing up.
const registerLimiter = rateLimit({
  store: newStore(),
  windowMs: 60 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  statusCode: statusCodes.TOO_MANY_REQUESTS,
  keyGenerator: (req) => `register:${clientIp(req)}`,
  handler: tooMany(
    "Too many accounts created from this address. Please try again later.",
  ),
});

// Changing a password requires the old one, so this is a brute-force surface
// for an attacker holding a stolen access token.
const changePasswordLimiter = rateLimit({
  store: newStore(),
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  statusCode: statusCodes.TOO_MANY_REQUESTS,
  keyGenerator: (req) => `change-password:${req.user?._id || clientIp(req)}`,
  handler: tooMany(
    "Too many password change attempts. Please try again in 15 minutes.",
  ),
});

// Platform operator sign-in: same policy as tenant login, separate counter
const platformLoginLimiter = rateLimit({
  store: newStore(),
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  statusCode: statusCodes.TOO_MANY_REQUESTS,
  keyGenerator: (req) => `platform-login:${clientIp(req)}:${accountKey(req)}`,
  handler: tooMany(
    "Too many failed sign-in attempts. Please try again in 15 minutes.",
  ),
});

// Submitting or resending the operator's SMS code. Counted per challenge rather
// than per IP: the OTP body carries no account identifier, so an IP-only counter
// would let one operator's wrong codes lock out every other operator behind the
// same address — and lock out the password step with them.
const platformOtpLimiter = rateLimit({
  store: newStore(),
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  statusCode: statusCodes.TOO_MANY_REQUESTS,
  keyGenerator: (req) => `platform-otp:${clientIp(req)}:${req.body?.challengeId || "-"}`,
  handler: tooMany("Too many attempts. Please sign in again."),
});

// Reports and dashboard widgets each run a batch of aggregations over the whole
// store, so they cost far more than an ordinary read. The global limiter (1000
// per IP per 15 minutes) is generous enough that one script could keep the
// database busy without ever tripping it. Counted per user, not per IP, so a
// shared office address is not one shared budget.
const reportLimiter = rateLimit({
  store: newStore(),
  windowMs: 60 * 1000,
  limit: Number(process.env.REPORT_RATE_LIMIT_MAX) || 60,
  standardHeaders: true,
  legacyHeaders: false,
  statusCode: statusCodes.TOO_MANY_REQUESTS,
  keyGenerator: (req) => `report:${req.user?._id || clientIp(req)}`,
  handler: tooMany("Too many report requests. Please wait a moment and try again."),
});

// The dashboard fires about 20 summary requests per load, and again each
// time the period changes, so the report limit (60 a minute) ran out after
// three clicks on the period selector. Its own, roomier budget per user.
const dashboardLimiter = rateLimit({
  store: newStore(),
  windowMs: 60 * 1000,
  limit: Number(process.env.DASHBOARD_RATE_LIMIT_MAX) || 300,
  standardHeaders: true,
  legacyHeaders: false,
  statusCode: statusCodes.TOO_MANY_REQUESTS,
  keyGenerator: (req) => `dashboard:${req.user?._id || clientIp(req)}`,
  handler: tooMany("Too many dashboard requests. Please wait a moment and try again."),
});

// Courier connection tests call the courier with the store's keys. Steadfast
// locks a key for 60 minutes after 10 failures in 5 minutes, so a seller
// clicking "Test connection" over and over must be stopped well before that.
// Keyed per store and courier: one store's tests never block another's.
const courierTestLimiter = rateLimit({
  store: newStore(),
  windowMs: 10 * 60 * 1000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
  statusCode: statusCodes.TOO_MANY_REQUESTS,
  keyGenerator: (req) => `courier-test:${getTenantId() || clientIp(req)}:${req.path}`,
  handler: tooMany("Too many connection tests. Please wait 10 minutes and try again."),
});

// The store a storefront call is made for. The storefront calls from its own
// server, so every shopper of every store shares that one IP; the host is only
// believed when the proxy sets it (see requestTenant.middleware).
//
// When STOREFRONT_API_KEY is set, the call must also carry it in
// `x-storefront-key`: the storefront reaches the API through the public proxy,
// so anyone can send x-tenant-host, and a made-up host per request would
// otherwise get a fresh bucket each time. Unset, the host alone is believed, as
// before, so a deploy that has not set the key on both services keeps working.
const hasStorefrontKey = (req) => {
  const expected = process.env.STOREFRONT_API_KEY?.trim();
  if (!expected) return true;
  const given = req.headers["x-storefront-key"];
  if (typeof given !== "string") return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

const storefrontHost = (req) => {
  if (!trustsHostHeader() || !hasStorefrontKey(req)) return "";
  const host = normalizeHost(req.headers["x-tenant-host"]);
  return typeof host === "string" ? host : "";
};

/**
 * The app-wide limiter, in front of every route. Callers are counted per IP,
 * except storefront calls: counted per IP, the shop's server spent the budget
 * for all its shoppers at once, and one busy crawler took every store offline.
 * Those get a budget per store instead. Limits are read per request, so a
 * changed env applies without rebuilding the app.
 *
 * Steadfast sends every store's webhooks from a few IPs, so a per-IP count would
 * let one busy store's deliveries block the rest; that hook has its own
 * per-store ceiling on Redis. Only it: the payment callbacks and the Pathao hook
 * have no other limiter and keep this one (F11).
 */
const createApiLimiter = (base = process.env.BASE_URL || "/api/v1") =>
  rateLimit({
    store: newStore(),
    windowMs: 15 * 60 * 1000,
    limit: (req) =>
      storefrontHost(req)
        ? Number(process.env.STOREFRONT_RATE_LIMIT_MAX) || 20000
        : Number(process.env.RATE_LIMIT_MAX) || 1000,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => {
      const host = storefrontHost(req);
      return host ? `storefront:${host}` : ipKeyGenerator(clientIp(req));
    },
    message: "Too many requests from this IP, please try again later.",
    // Couriers call from shared IPs for every store: each webhook has its own per-store limiter
    skip: (req) => req.path.startsWith(`${base}/hooks/steadfast/`) || req.path.startsWith(`${base}/hooks/pathao/`),
  });

// Test hook: forget every counter so one suite's attempts cannot spill into the next
/**
 * Domain verification performs a live DNS lookup, so an operator clicking
 * "verify" repeatedly while waiting for propagation would aim a burst of
 * outbound queries at the seller's nameservers. Keyed per domain so checking
 * one store's domain never blocks another's.
 */
const domainVerifyLimiter = rateLimit({
  store: newStore(),
  windowMs: 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  statusCode: statusCodes.TOO_MANY_REQUESTS,
  keyGenerator: (req) => `domain-verify:${req.params?.domainId || clientIp(req)}`,
  handler: tooMany("Too many verification attempts. DNS changes take a few minutes to propagate."),
});

// Steadfast's webhook, per store key: a ceiling far above any real delivery rate, on Redis so it
// holds across replicas. Only accepted requests stay counted: a request answered 4xx/5xx (a failed
// token or signature check, the failure budget's 429, the ceiling's own 429) is taken back off
// (skipFailedRequests), so a flood of bad requests to a known URL cannot use up the ceiling and
// crowd out Steadfast's signed deliveries. Unauthenticated requests have their own, lower budget
// (hookFailureBudget). Not in `stores`: the test harness resets it with its Redis flush.
const steadfastHookLimiter = rateLimit({
  store: new RedisRateStore({ prefix: "p:rl:steadfast-hook:" }),
  windowMs: 60 * 1000,
  // Read per request, so an operator's change (and a test's override) applies without a reload
  limit: () => Number(process.env.COURIER_WEBHOOK_CEILING_PER_MIN) || 1200,
  standardHeaders: true,
  legacyHeaders: false,
  statusCode: statusCodes.TOO_MANY_REQUESTS,
  keyGenerator: (req) => req.params.webhookKey,
  skipFailedRequests: true,
  // A Redis outage answers totalHits 0 (fail open), which this check would report as a bug
  validate: { positiveHits: false },
  handler: (req, res, next, options) => res.status(options.statusCode).json({ status: "error", message: "Too many requests" }),
});

// Pathao's webhook, per store key: the same rules as Steadfast's (accepted requests only count;
// unauthenticated ones have hookFailureBudget), on its own Redis counter.
const pathaoHookLimiter = rateLimit({
  store: new RedisRateStore({ prefix: "p:rl:pathao-hook:" }),
  windowMs: 60 * 1000,
  limit: () => Number(process.env.COURIER_WEBHOOK_CEILING_PER_MIN) || 1200,
  standardHeaders: true,
  legacyHeaders: false,
  statusCode: statusCodes.TOO_MANY_REQUESTS,
  keyGenerator: (req) => req.params.webhookKey,
  skipFailedRequests: true,
  validate: { positiveHits: false },
  handler: (req, res, next, options) => res.status(options.statusCode).json({ status: "error", message: "Too many requests" }),
});

const HOOK_FAIL_TTL_SECONDS = 120;
let hookBudgetWarnAt = -Infinity;
// INCR and the expiry in one step (fix M1): a key never stays without a TTL
const HOOK_FAIL_INCREMENT = `
local n = redis.call('INCR', KEYS[1])
if redis.call('TTL', KEYS[1]) < 0 then
  redis.call('EXPIRE', KEYS[1], ARGV[1])
end
return n
`;

/**
 * The unauthenticated budget of one store's Steadfast webhook: counts requests that failed the
 * token or signature check, per webhook key and clock minute. Resolves true while the count is
 * within COURIER_WEBHOOK_RATE_PER_MIN (120). Never throws: Redis trouble answers true (fail open),
 * without waiting on a Redis that is not ready.
 */
const hookFailureBudget = async (webhookKey, { now = Date.now(), client } = {}) => {
  try {
    const redis = client || require("../config/redis.config").cache;
    if (!isReady(redis)) throw new Error("not ready");
    const key = `p:courier:hook-fail:${webhookKey}:${Math.floor(now / 60000)}`;
    const count = Number(await withTimeout(redis.eval(HOOK_FAIL_INCREMENT, 1, key, HOOK_FAIL_TTL_SECONDS)));
    return count <= (Number(process.env.COURIER_WEBHOOK_RATE_PER_MIN) || 120);
  } catch {
    if (Date.now() - hookBudgetWarnAt >= 60000) {
      hookBudgetWarnAt = Date.now();
      console.warn("[Courier:webhook] failure budget unavailable");
    }
    return true;
  }
};

const UNKNOWN_KEY_WINDOW_MS = 15 * 60 * 1000;
let unknownBudgetWarnAt = -Infinity;

/**
 * The per-IP budget for Steadfast webhook keys that match no live store (final re-review N1).
 * Called only after the store lookup found no tenant, or a cancelled one, so a key that resolves
 * to a live store never touches this counter: Steadfast sends every store's webhooks from a few
 * shared IPs, and a counter in front of the lookup let unknown keys block valid stores.
 * Counts per client IP and 15-minute window; resolves true while the count is within
 * COURIER_WEBHOOK_UNKNOWN_PER_IP (300). Never throws: Redis trouble answers true (fail open),
 * without waiting on a Redis that is not ready.
 */
const unknownKeyBudget = async (ip, { now = Date.now(), client } = {}) => {
  try {
    const redis = client || require("../config/redis.config").cache;
    if (!isReady(redis)) throw new Error("not ready");
    const key = `p:courier:hook-unknown:${ip}:${Math.floor(now / UNKNOWN_KEY_WINDOW_MS)}`;
    const count = Number(await withTimeout(redis.eval(HOOK_FAIL_INCREMENT, 1, key, UNKNOWN_KEY_WINDOW_MS / 1000)));
    return count <= (Number(process.env.COURIER_WEBHOOK_UNKNOWN_PER_IP) || 300);
  } catch {
    if (Date.now() - unknownBudgetWarnAt >= 60000) {
      unknownBudgetWarnAt = Date.now();
      console.warn("[Courier:webhook] unknown-key budget unavailable");
    }
    return true;
  }
};

// The legacy (courierV2 off) Steadfast hook: the global per-IP limiter skips /hooks/steadfast/
// for every store (it runs before the store is known), so the Bearer-only legacy handler gets the
// same per-IP limit back here, at the global numbers (fix M2)
const legacySteadfastHookLimiter = rateLimit({
  store: newStore(),
  windowMs: 15 * 60 * 1000,
  limit: () => Number(process.env.RATE_LIMIT_MAX) || 1000,
  standardHeaders: true,
  legacyHeaders: false,
  statusCode: statusCodes.TOO_MANY_REQUESTS,
  keyGenerator: (req) => `legacy-steadfast-hook:${clientIp(req)}`,
  handler: (req, res, next, options) => res.status(options.statusCode).json({ status: "error", message: "Too many requests" }),
});

const resetRateLimitCounters = () => stores.forEach((store) => store.resetAll());

// Product search is public (the storefront calls it without a token), so it
// is capped per caller: generous for search-as-you-type, too low to keep the
// catalogue busy on purpose. Signed-in staff are counted per account.
const searchLimiter = rateLimit({
  store: newStore(),
  windowMs: 60 * 1000,
  limit: 120,
  standardHeaders: true,
  legacyHeaders: false,
  statusCode: statusCodes.TOO_MANY_REQUESTS,
  keyGenerator: (req) => `search:${req.user?._id || clientIp(req)}`,
  handler: tooMany("Too many searches. Please wait a moment and try again."),
});

// Coupon codes are guessable, so wrong codes are capped per shopper. Storefront
// calls arrive from the shop's server, which shares one IP for every shopper,
// so the shopper's own id (account or guest) is the key, the IP the fallback.
const couponLimiter = rateLimit({
  store: newStore(),
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  statusCode: statusCodes.TOO_MANY_REQUESTS,
  keyGenerator: (req) => `coupon:${req.user?._id || req.guestId || clientIp(req)}`,
  handler: tooMany("Too many coupon attempts. Please try again in 15 minutes."),
});

// The checkout page saves what is typed as an incomplete order, a few times a
// minute at most while a shopper types; this only stops a script hammering it
const incompleteLimiter = rateLimit({
  store: newStore(),
  windowMs: 10 * 60 * 1000,
  limit: 60,
  standardHeaders: true,
  legacyHeaders: false,
  statusCode: statusCodes.TOO_MANY_REQUESTS,
  keyGenerator: (req) => `incomplete:${req.user?._id || req.guestId || clientIp(req)}`,
  handler: tooMany("Too many requests. Please wait a moment."),
});

// Public order tracking, failed lookups only: a shopper checking their own
// parcel never burns quota. The storefront calls from its own server, so the
// IP is shared by every shopper; the limits are therefore per looked-up key,
// one for phone numbers and one for invoice numbers.
const trackKey = (part) => String(part || "").replace(/\s+/g, "").toLowerCase().slice(-32) || "-";
const trackLimiter = (name, pick) =>
  rateLimit({
    store: newStore(),
    windowMs: 15 * 60 * 1000,
    limit: 20,
    standardHeaders: true,
    legacyHeaders: false,
    skipSuccessfulRequests: true,
    statusCode: statusCodes.TOO_MANY_REQUESTS,
    // A lookup by the other key is not counted here, or every such lookup
    // would share one bucket
    skip: (req) => !String(pick(req.body) || "").trim(),
    keyGenerator: (req) => `track-${name}:${clientIp(req)}:${trackKey(pick(req.body))}`,
    handler: tooMany("Too many lookups. Please try again in 15 minutes."),
  });
const trackOrderLimiter = [
  trackLimiter("phone", (body) => String(body?.phone || "").replace(/\D/g, "").slice(-10)),
  trackLimiter("invoice", (body) => body?.invoice),
];

// Storefront Contact page. Calls arrive from the shop's server (one shared IP),
// so the caps are per store: a few messages per sender email, and a ceiling
// for the whole store so a flood cannot bury real messages.
const contactStore = (req) => String(req.tenant?._id || clientIp(req));
const contactLimiter = [
  rateLimit({
    store: newStore(),
    windowMs: 60 * 60 * 1000,
    limit: 5,
    standardHeaders: true,
    legacyHeaders: false,
    statusCode: statusCodes.TOO_MANY_REQUESTS,
    keyGenerator: (req) =>
      `contact-email:${contactStore(req)}:${String(req.body?.email || "").trim().toLowerCase().slice(0, 254) || "-"}`,
    handler: tooMany("You have sent several messages already. Please try again in an hour."),
  }),
  rateLimit({
    store: newStore(),
    windowMs: 60 * 60 * 1000,
    limit: 100,
    standardHeaders: true,
    legacyHeaders: false,
    statusCode: statusCodes.TOO_MANY_REQUESTS,
    keyGenerator: (req) => `contact-store:${contactStore(req)}`,
    handler: tooMany("We are receiving a lot of messages right now. Please try again later."),
  }),
];

// Storefront footer Subscribe box. Like the contact form, calls arrive from the
// shop's server, so the caps are per store: a few tries per address, and a
// ceiling for the whole store so a script cannot fill the list.
const subscribeLimiter = [
  rateLimit({
    store: newStore(),
    windowMs: 60 * 60 * 1000,
    limit: 5,
    standardHeaders: true,
    legacyHeaders: false,
    statusCode: statusCodes.TOO_MANY_REQUESTS,
    keyGenerator: (req) =>
      `subscribe-email:${contactStore(req)}:${String(req.body?.email || "").trim().toLowerCase().slice(0, 254) || "-"}`,
    handler: tooMany("Too many attempts for this email. Please try again in an hour."),
  }),
  rateLimit({
    store: newStore(),
    windowMs: 60 * 60 * 1000,
    limit: 300,
    standardHeaders: true,
    legacyHeaders: false,
    statusCode: statusCodes.TOO_MANY_REQUESTS,
    keyGenerator: (req) => `subscribe-store:${contactStore(req)}`,
    handler: tooMany("We are receiving a lot of sign-ups right now. Please try again later."),
  }),
];

module.exports = {
  createApiLimiter,
  contactLimiter,
  incompleteLimiter,
  subscribeLimiter,
  trackOrderLimiter,
  couponLimiter,
  searchLimiter,
  reportLimiter,
  dashboardLimiter,
  courierTestLimiter,
  steadfastHookLimiter,
  pathaoHookLimiter,
  hookFailureBudget,
  unknownKeyBudget,
  clientIp,
  legacySteadfastHookLimiter,
  domainVerifyLimiter,
  platformLoginLimiter,
  platformOtpLimiter,
  resetRateLimitCounters,
  loginLimiter,
  passwordResetLimiter,
  resetSubmitLimiter,
  shopResetSubmitLimiter,
  registerLimiter,
  changePasswordLimiter,
};
