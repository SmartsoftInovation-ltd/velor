const { asynchandeler } = require("../lib/asyncHandeler");
const { apiResponse } = require("../utils/apiResponse");
const { customError } = require("../lib/CustomError");
const { statusCodes } = require("../constant/constant");
const { getTenantId } = require("../tenancy/context");
const TenantSettings = require("../models/platform/tenantSettings.model");
const settings = require("../settings/settings.service");
const { SECTIONS } = require("../settings/definitions");
const { describeSections } = require("../settings/schema");
const { runSettingsTest } = require("../settings/testers");
const { logAudit } = require("../service/audit.service");
const integrationState = require("../service/couriers/courierIntegrationState.service");
const { createPauseStore, keyFingerprint } = require("../service/couriers/courierPauseStore");
const crypto = require("crypto");
const Tenant = require("../models/platform/tenant.model");
const { PREVIOUS_TOKEN_GRACE_MS } = require("../service/couriers/providers/steadfast/steadfastWebhook");
const { getProvider } = require("../service/couriers/providers");
const { listLogs: readLogs } = require("../service/couriers/courierLogs.service");
const { isOwner } = require("../tenancy/rbac");
const { courierContextFrom } = require("../integrations/config");
const courierStores = require("../service/couriers/courierStores.service");

// A seller connects their own courier account from Courier Settings. Only the
// fields marked ownerEditable are theirs (Steadfast: on/off, API key, secret
// key); the base URL and the webhook token stay with the platform. Every other
// store setting is still platform-only (see sellerSettingsRemoved.test.js).
const COURIERS = ["steadfast", "pathao"];

const sectionOr404 = (courier) => {
  if (!COURIERS.includes(courier)) throw new customError("Unknown courier", statusCodes.NOT_FOUND);
  return courier;
};

const ownerFields = (courier) =>
  Object.entries(SECTIONS[courier].fields)
    .filter(([, field]) => field.ownerEditable)
    .map(([name]) => name);

// The generic settings form's schema, cut down to what the seller may see
const schemaFor = (courier) => {
  const [section] = describeSections([courier]);
  const allowed = ownerFields(courier);
  return { ...section, fields: section.fields.filter((field) => allowed.includes(field.name)) };
};

const viewOf = async (courier, req) => {
  const tenantId = getTenantId();
  const [masked, features, tenant] = await Promise.all([
    settings.getMaskedSettings(tenantId),
    settings.getFeatures(tenantId),
    Tenant.findById(tenantId).select("webhookKey").lean(),
  ]);
  const allowed = ownerFields(courier);
  const values = Object.fromEntries(Object.entries(masked[courier]).filter(([name]) => allowed.includes(name)));
  const suspension = await createPauseStore().getProviderSuspension(courier);
  const provider = getProvider(courier);
  const capabilities = provider.capabilities();
  const health = integrationState.toHealth(await integrationState.getState(courier), {
    providerSuspended: suspension?.message ?? null,
  });
  // When the cached access token expires (ISO text); null for a courier with no token or while the
  // credentials are incomplete. Never the token.
  const current = await settings.getSettings(tenantId);
  health.tokenExpiresAt = await provider.tokenExpiresAt(courierContextFrom(courier, tenantId, current));
  return {
    schema: schemaFor(courier),
    values,
    connected: Boolean(features.couriers?.[courier]),
    health,
    capabilities,
    editable: allowed,
    // The URL to paste into Steadfast, and whether a token is set (never the token itself)
    webhookUrl: tenant ? settings.getWebhookUrls(tenant, `${req.protocol}://${req.get("host")}`)[courier] ?? null : null,
    webhookToken: masked[courier].webhookToken ?? { isSet: false, last4: "", updatedAt: null },
  };
};

// @desc  The store's courier connection: form schema, masked values, status
exports.getCourierSettings = asynchandeler(async (req, res) => {
  const courier = sectionOr404(req.params.courier);
  return apiResponse.sendSuccess(res, statusCodes.OK, "Courier settings", await viewOf(courier, req));
});

// @desc  Save the store's courier keys. Secrets are never sent back.
exports.saveCourierSettings = asynchandeler(async (req, res) => {
  const courier = sectionOr404(req.params.courier);
  const tenantId = getTenantId();
  // The values the old credentials were saved under: their token and pause are cleared below
  settings.invalidateSettingsCache(tenantId);
  const before = await settings.getSettings(tenantId);
  const result = await settings.updateSection(tenantId, courier, req.body, {
    allowedFields: ownerFields(courier),
    updatedBy: req.user?._id || null,
    uniqueKey: true,
  });

  // The old failure belonged to the old keys
  const credentialFields = Object.entries(SECTIONS[courier].fields).filter(([, f]) => f.credential).map(([name]) => name);
  if (credentialFields.some((name) => result.changes.includes(`${courier}.${name}`))) {
    await integrationState.resetForNewKeys(courier);
    // The keys are already saved: a failed clean-up must not turn the save into a 500 or skip the audit.
    try {
      await getProvider(courier).forgetCredentials(courierContextFrom(courier, tenantId, before));
    } catch {
      console.error(`[Courier:${courier}] forget credentials ERR`);
    }
  }

  if (result.changes.length) {
    // Field names only: the audit log must never hold a key
    logAudit({
      req,
      action: "UPDATE",
      entityType: "courier-settings",
      entityId: getTenantId(),
      entityLabel: courier,
      before: { changed: [] },
      after: { changed: result.changes },
    });
  }

  return apiResponse.sendSuccess(res, statusCodes.OK, "Courier settings saved", await viewOf(courier, req));
});

// A store saved before R7 has no fingerprint yet: a key that just worked gets one, unless another
// store already holds it (then both stay as they are). Never fails the test.
const stampKeyHash = async (courier, apiKey) => {
  try {
    if (!SECTIONS[courier].fields.keyHash || typeof apiKey !== "string" || apiKey === "") return;
    const tenantId = getTenantId();
    const hash = keyFingerprint(apiKey);
    const stored = await TenantSettings.findOne({ tenantId }).select(`data.${courier}.keyHash`).lean();
    if (stored?.data?.[courier]?.keyHash === hash || (await settings.keyUsedElsewhere(courier, hash, tenantId))) return;
    await settings.updateSection(tenantId, courier, {}, { internalValues: { keyHash: hash } });
  } catch {
    console.warn("[Courier:settings] key fingerprint not stored");
  }
};

// @desc  Test the saved keys against the courier (Steadfast: read the balance)
exports.testCourierSettings = asynchandeler(async (req, res) => {
  const courier = sectionOr404(req.params.courier);
  const values = (await settings.getSettings(getTenantId()))[courier];
  const result = await runSettingsTest(courier, values, { tenantId: getTenantId(), onAccountEvent: integrationState.accountEventHandler(courier) });
  if (result.ok) {
    await integrationState.recordSuccess(courier);
    if (courier === "steadfast") await stampKeyHash(courier, values.apiKey);
  }
  return apiResponse.sendSuccess(res, statusCodes.OK, result.ok ? "Connection OK" : "Connection failed", result);
});

// @desc  Make a new webhook token. It is shown once, in this answer; the old one keeps working for 48 h.
exports.rotateWebhookToken = asynchandeler(async (req, res) => {
  const courier = sectionOr404(req.params.courier);
  if (!SECTIONS[courier].fields.webhookToken) {
    throw new customError(`Webhook tokens are not supported by ${courier}`, 422, "ACTION_NOT_SUPPORTED");
  }
  const tenantId = getTenantId();
  const current = (await settings.getSettings(tenantId))[courier];
  const previous = current.webhookToken || null;

  const token = crypto.randomBytes(32).toString("base64url");
  const rotatedAt = new Date();
  await settings.updateSection(
    tenantId,
    courier,
    { webhookToken: token, webhookTokenPrevious: previous },
    {
      allowedFields: ["webhookToken", "webhookTokenPrevious"],
      // Internal: no PATCH (seller or platform) can move the start of the 48 h grace
      internalValues: { webhookTokenRotatedAt: rotatedAt.toISOString() },
      updatedBy: req.user?._id || null,
    },
  );

  // Field names only: the audit log must never hold a token
  logAudit({
    req,
    action: "UPDATE",
    entityType: "courier-settings",
    entityId: tenantId,
    entityLabel: courier,
    before: { changed: [] },
    after: { changed: [`${courier}.webhookToken`] },
  });

  // The token leaves the server only here: no cache or proxy may keep it
  res.set("Cache-Control", "no-store");
  return apiResponse.sendSuccess(res, statusCodes.OK, "Webhook token created", {
    token,
    previousValidUntil: previous ? new Date(rotatedAt.getTime() + PREVIOUS_TOKEN_GRACE_MS).toISOString() : null,
  });
});

// @desc  S5: redacted courier calls (type=api) or webhook deliveries (type=webhook), newest first.
//        Webhook bodies are masked, and shown only to the owner role (F26: includes superadmin).
exports.listLogs = asynchandeler(async (req, res) => {
  sectionOr404(req.params.courier);
  const data = await readLogs({ ...req.query, provider: req.params.courier }, { canSeeBody: isOwner(req.user) });
  return apiResponse.sendSuccess(res, statusCodes.OK, "Integration logs", data);
});

// @desc  The pickup stores of the seller's courier account, for the store picker. Works while the
//        courier is switched off, so a store can be chosen before enabling.
exports.listCourierStores = asynchandeler(async (req, res) => {
  const courier = sectionOr404(req.params.courier);
  const provider = getProvider(courier);
  if (!provider.capabilities().stores) {
    throw new customError(`Stores are not supported by ${courier}`, 422, "ACTION_NOT_SUPPORTED");
  }
  const tenantId = getTenantId();
  const ctx = courierContextFrom(courier, tenantId, await settings.getSettings(tenantId));
  if (provider.accountKey(ctx) === null) {
    throw new customError("Save the Pathao client ID, client secret, login email and password first.", 422, "COURIER_NOT_CONFIGURED");
  }
  return apiResponse.sendSuccess(res, statusCodes.OK, "Courier stores", await courierStores.listStores(provider, ctx));
});
