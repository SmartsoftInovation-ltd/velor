// Pathao city/zone/area lists (locations.md, PTH-008). The lists are reference data, assumed the
// same for every merchant (U14), so they are cached under platform keys for 7 days
// (database-design §4). A miss fetches once under a short Redis lock so many tenants do not
// stampede Pathao. Redis comes in injected (resolved lazily otherwise) and every Redis failure
// falls back to fetching directly: the cache must never block a lookup. HTTP goes through the
// Pathao client passed in by the caller; this file never sees a token.

const crypto = require("crypto");
const { customError } = require("../../../../lib/CustomError");

const LOCATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const LOCK_TTL_MS = 10000;
const DEFAULT_WAIT_MS = 3000;
const WAIT_STEP_MS = 100;
const ENVIRONMENTS = new Set(["live", "sandbox"]);
const CACHE_WARNING = "[Courier:pathao] location-cache unavailable";

// level -> how to call the client, which key suffix to use, and which row fields to read.
const LEVELS = Object.freeze({
  city: { plural: "cities", fetch: (client) => client.cities(), id: "city_id", name: "city_name" },
  zone: { plural: "zones", fetch: (client, parentId) => client.zones(parentId), id: "zone_id", name: "zone_name" },
  area: { plural: "areas", fetch: (client, parentId) => client.areas(parentId), id: "area_id", name: "area_name", flags: true },
});

// Spelling pairs seen in Bangladeshi addresses (field-validation.md, "Address ids" step 3).
const CITY_ALIASES = Object.freeze([
  ["chattogram", "chittagong"],
  ["cumilla", "comilla"],
  ["barishal", "barisal"],
  ["jashore", "jessore"],
  ["bogura", "bogra"],
]);

const validationError = (message) => new customError(message, 422, "COURIER_VALIDATION_FAILED");
const notConfigured = () => new customError("Pathao is not configured for this store", 422, "COURIER_NOT_CONFIGURED");
const unavailable = () => new customError("Pathao locations are unavailable. Try again later.", 502, "COURIER_UNAVAILABLE");

const positiveIntId = (v) => {
  const n = typeof v === "number" ? v : /^\d+$/.test(String(v ?? "")) ? Number(v) : NaN;
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};
const isTrue = (v) => v === true || v === 1 || v === "1";

function locationKey(environment, level, parentId) {
  const base = `p:courier:pathao:loc:${environment}:${LEVELS[level].plural}`;
  return level === "city" ? base : `${base}:${parentId}`;
}

// Trimmed, case-folded, inner whitespace collapsed.
const fold = (v) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().toLowerCase() : "");
const cityName = (row) => (row && typeof row === "object" ? fold(row.city_name ?? row.name) : "");

// Returns the matching row from `cities` (raw {city_id, city_name} or normalised {id, name}),
// or null. An exact match wins over an alias match.
function matchCity(name, cities) {
  const wanted = fold(name);
  if (!wanted || !Array.isArray(cities)) return null;
  const exact = cities.find((row) => cityName(row) === wanted);
  if (exact) return exact;
  const group = CITY_ALIASES.find((g) => g.includes(wanted));
  if (!group) return null;
  return cities.find((row) => group.includes(cityName(row))) || null;
}

function normalise(level, data) {
  const spec = LEVELS[level];
  const rows = data && Array.isArray(data.data) ? data.data : [];
  const out = [];
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const id = positiveIntId(row[spec.id]);
    const name = typeof row[spec.name] === "string" ? row[spec.name].replace(/\s+/g, " ").trim() : "";
    if (id === null || !name) continue;
    const item = { id, name };
    if (spec.flags) {
      item.homeDelivery = isTrue(row.home_delivery_available);
      item.pickup = isTrue(row.pickup_available);
    }
    out.push(item);
  }
  return out;
}

function createLocations({
  redis,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  waitMs = DEFAULT_WAIT_MS,
} = {}) {
  // Resolved on first use: requiring redis.config opens a connection.
  const r = () => redis || require("../../../../config/redis.config").cache;
  const inflight = new Map();
  let warned = false;
  const warnCache = () => {
    if (!warned) console.warn(CACHE_WARNING);
    warned = true;
  };

  // {list, down}: list is null on a miss or an unreadable value; down when Redis threw.
  async function readCache(key) {
    let raw;
    try {
      raw = await r().get(key);
    } catch {
      warnCache();
      return { list: null, down: true };
    }
    try {
      const list = raw ? JSON.parse(raw) : null;
      return { list: Array.isArray(list) ? list : null, down: false };
    } catch {
      return { list: null, down: false };
    }
  }

  async function safe(fn) {
    try {
      return await fn(r());
    } catch {
      warnCache();
      return null;
    }
  }

  async function fetchAndSave(key, level, parentId, client) {
    const env = await LEVELS[level].fetch(client, parentId);
    if (!env || !env.ok) {
      // A 404 on a zone or area list means the parent id is unknown to Pathao.
      if (env && env.error && env.error.code === "COURIER_VALIDATION_FAILED") {
        throw validationError("Pathao does not know this city or zone");
      }
      throw unavailable();
    }
    const list = normalise(level, env.data);
    // An empty answer is not cached: it may be a glitch, and 7 days is a long time to keep it.
    if (list.length) await safe((c) => c.set(key, JSON.stringify(list), "PX", LOCATION_TTL_MS));
    return list;
  }

  async function load(key, level, parentId, client, redisDown) {
    if (redisDown) return fetchAndSave(key, level, parentId, client);
    const lockKey = `${key}:lock`;
    const owner = crypto.randomBytes(8).toString("hex");
    const got = await safe((c) => c.set(lockKey, owner, "NX", "PX", LOCK_TTL_MS));
    if (got === "OK") {
      try {
        return await fetchAndSave(key, level, parentId, client);
      } finally {
        await safe(async (c) => {
          if ((await c.get(lockKey)) === owner) await c.del(lockKey);
        });
      }
    }
    // Someone else is fetching: wait for their answer, then fetch ourselves rather than fail.
    for (let waited = 0; waited < waitMs; waited += WAIT_STEP_MS) {
      await sleep(WAIT_STEP_MS);
      const { list } = await readCache(key);
      if (list) return list;
    }
    return fetchAndSave(key, level, parentId, client);
  }

  // level: "city" | "zone" | "area"; parentId: the city id for zones, the zone id for areas.
  async function list(environment, level, parentId, client) {
    if (!ENVIRONMENTS.has(environment)) throw notConfigured();
    if (!Object.prototype.hasOwnProperty.call(LEVELS, level)) {
      throw validationError("Location level must be city, zone or area");
    }
    let id = null;
    if (level !== "city") {
      id = positiveIntId(parentId);
      if (id === null) throw validationError(`${level === "zone" ? "City" : "Zone"} id must be a positive integer`);
    }
    const key = locationKey(environment, level, id);
    const { list: cached, down } = await readCache(key);
    if (cached) return cached;

    // The single flight is shared across tenants, so only a success is shared: if another
    // caller's fetch fails with a coded error (e.g. its own COURIER_AUTH_FAILED), this caller
    // retries with its own client instead of inheriting that tenant's error.
    if (inflight.has(key)) {
      try {
        return await inflight.get(key);
      } catch (err) {
        if (!(err && err.code)) throw err;
        return load(key, level, id, client, down);
      }
    }
    const flight = load(key, level, id, client, down).finally(() => inflight.delete(key));
    inflight.set(key, flight);
    return flight;
  }

  return { list };
}

module.exports = { createLocations, matchCity, locationKey, CITY_ALIASES, LOCATION_TTL_MS };
