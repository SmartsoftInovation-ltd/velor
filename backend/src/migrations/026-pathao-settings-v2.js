const TenantSettings = require("../models/platform/tenantSettings.model");
const settings = require("../settings/settings.service");
const { SECTIONS } = require("../settings/definitions");
const { runForTenant, runAsPlatform, getTenantId } = require("../tenancy/context");
const { PATHAO_BASE_URLS } = require("../service/couriers/providers/pathao/pathaoClient");

const DOWN =
  "Unset data.pathao.environment, data.pathao.accountHash and re-enable stores listed as disabled; baseUrl was never removed, so the old reader keeps working.";

const originOf = (value) => {
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
};

// Pathao's stored baseUrl -> environment. Only the origin counts (path and query are ignored);
// anything we do not recognise is treated as live and flagged so the store is disabled for review.
const environmentFor = (baseUrl) => {
  const text = typeof baseUrl === "string" ? baseUrl.trim().toLowerCase() : "";
  if (!text) return { environment: "live", unknown: false };
  const origin = originOf(text);
  if (origin === originOf(PATHAO_BASE_URLS.live)) return { environment: "live", unknown: false };
  if (origin === originOf(PATHAO_BASE_URLS.sandbox)) return { environment: "sandbox", unknown: false };
  return { environment: "live", unknown: true };
};

const hostOf = (value) => {
  try {
    return new URL(String(value).trim()).host || "(unparseable)";
  } catch {
    return "(unparseable)";
  }
};

// The old single token key, never the per-account `…:token:<hash>` keys. A Redis error is not fatal.
const deleteLegacyToken = async (tenantId) => {
  try {
    await require("../config/redis.config").cache.del(`t:${tenantId}:courier:pathao:token`);
    return true;
  } catch {
    return false;
  }
};

const migrate = async () => {
  const tenantId = getTenantId();
  if (!tenantId) throw new Error("026-pathao-settings-v2 must run inside a tenant");

  const doc = await runAsPlatform(() => TenantSettings.findOne({ tenantId }).lean());
  const pathao = doc?.data?.pathao;
  if (!pathao) return { skipped: "no pathao section" };
  if (pathao.environment !== undefined) return { skipped: "already migrated" };

  const { environment, unknown } = environmentFor(pathao.baseUrl);
  const $set = { "data.pathao.environment": environment };
  if (unknown) $set["data.pathao.enabled"] = false;

  // Live accounts only; the same fingerprint the settings writer stores (definitions.js)
  let accountHashStamped = false;
  if (pathao.accountHash === undefined) {
    const hash = SECTIONS.pathao.unique.fingerprint({ environment, clientId: pathao.clientId, username: pathao.username });
    if (hash) {
      $set["data.pathao.accountHash"] = hash;
      accountHashStamped = true;
    }
  }

  // Raw write: the filter makes a concurrent run a no-op
  const written = await runAsPlatform(() =>
    TenantSettings.updateOne(
      { tenantId, "data.pathao": { $exists: true }, "data.pathao.environment": { $exists: false } },
      { $set, $inc: { version: 1 } },
    ),
  );
  if (!written.modifiedCount) return { skipped: "already migrated" };
  settings.invalidateSettingsCache(tenantId);

  const tokenKeyDeleted = await deleteLegacyToken(tenantId);
  return {
    environment,
    disabled: unknown,
    note: unknown ? `Unknown Pathao URL ${hostOf(pathao.baseUrl)}; check and re-enable` : null,
    tokenKeyDeleted,
    accountHashStamped,
    down: DOWN,
  };
};

module.exports = {
  name: "026-pathao-settings-v2",
  environmentFor,
  migrate,
  up: async ({ tenant }) => runForTenant(tenant._id, () => migrate()),
};
