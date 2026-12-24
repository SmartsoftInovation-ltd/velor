const { asynchandeler } = require("../lib/asyncHandeler");
const { apiResponse } = require("../utils/apiResponse");
const { customError } = require("../lib/CustomError");
const { statusCodes } = require("../constant/constant");
const { getTenantId, runAsPlatform } = require("../tenancy/context");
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

// A seller connects their own courier account from Courier Settings. Only the
// fields marked ownerEditable are theirs (Steadfast: on/off, API key, secret
// key); the base URL and the webhook token stay with the platform. Every other
// store setting is still platform-only (see sellerSettingsRemoved.test.js).
const COURIERS = ["steadfast"];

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
  return {
    schema: schemaFor(courier),
    values,
    connected: Boolean(features.couriers?.[courier]),
    health: integrationState.toHealth(await integrationState.getState(courier), {
      providerSuspended: suspension?.message ?? null,
    }),
    capabilities: getProvider(courier).capabilities(),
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

// R7: one Steadfast key connects one store. The store keeps only a one-way fingerprint of its key
// (`keyHash`, an internal setting): never shown, never logged, and the 409 does not say who holds it.
const keyUsedElsewhere = (courier, hash, tenantId) =>
  runAsPlatform(() => TenantSettings.exists({ [`data.${courier}.keyHash`]: hash, tenantId: { $ne: tenantId } }));

// The fingerprint a save of `apiKey` must store: a new hash, null to clear it, undefined to leave it
const keyHashFor = async (courier, body, tenantId) => {
  if (!SECTIONS[courier].fields.keyHash) return undefined;
  if (body?.apiKey === null) return null;
  // An empty or non-string key is left for the settings validation to refuse (400)
  if (typeof body?.apiKey !== "string" || body.apiKey === "") return undefined;
  const hash = keyFingerprint(body.apiKey);
  if (await keyUsedElsewhere(courier, hash, tenantId)) {
    throw new customError("These Steadfast keys are already connected to another store.", statusCodes.CONFLICT, "COURIER_KEY_IN_USE");
  }
  return hash;
};

// @desc  Save the store's courier keys. Secrets are never sent back.
exports.saveCourierSettings = asynchandeler(async (req, res) => {
  const courier = sectionOr404(req.params.courier);
  const keyHash = await keyHashFor(courier, req.body, getTenantId());
  const result = await settings.updateSection(getTenantId(), courier, req.body, {
    allowedFields: ownerFields(courier),
    updatedBy: req.user?._id || null,
    internalValues: keyHash === undefined ? {} : { keyHash },
  });

  // The old failure belonged to the old keys
  if (["apiKey", "secretKey"].some((name) => result.changes.includes(`${courier}.${name}`))) {
    await integrationState.resetForNewKeys(courier);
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
    if (stored?.data?.[courier]?.keyHash === hash || (await keyUsedElsewhere(courier, hash, tenantId))) return;
    await settings.updateSection(tenantId, courier, {}, { internalValues: { keyHash: hash } });
  } catch {
    console.warn("[Courier:settings] key fingerprint not stored");
  }
};

// @desc  Test the saved keys against the courier (Steadfast: read the balance)
exports.testCourierSettings = asynchandeler(async (req, res) => {
  const courier = sectionOr404(req.params.courier);
  const values = (await settings.getSettings(getTenantId()))[courier];
  const result = await runSettingsTest(courier, values, { onAccountEvent: integrationState.accountEventHandler(courier) });
  if (result.ok) {
    await integrationState.recordSuccess(courier);
    await stampKeyHash(courier, values.apiKey);
  }
  return apiResponse.sendSuccess(res, statusCodes.OK, result.ok ? "Connection OK" : "Connection failed", result);
});

// @desc  Make a new webhook token. It is shown once, in this answer; the old one keeps working for 48 h.
exports.rotateWebhookToken = asynchandeler(async (req, res) => {
  const courier = sectionOr404(req.params.courier);
  const tenantId = getTenantId();
  const current = (await settings.getSettings(tenantId))[courier];
  const previous = current.webhookToken || null;

  const token = crypto.randomBytes(32).toString("base64url");
  const rotatedAt = new Date();
  await settings.updateSection(
    tenantId,
    courier,
    { webhookToken: token, webhookTokenPrevious: previous, webhookTokenRotatedAt: rotatedAt.toISOString() },
    { allowedFields: ["webhookToken", "webhookTokenPrevious", "webhookTokenRotatedAt"], updatedBy: req.user?._id || null },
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

// @desc  S5: redacted Steadfast calls (type=api) or webhook deliveries (type=webhook), newest first.
//        Webhook bodies are masked, and shown only to the owner role (F26: includes superadmin).
exports.listLogs = asynchandeler(async (req, res) => {
  sectionOr404(req.params.courier);
  const data = await readLogs(req.query, { canSeeBody: isOwner(req.user) });
  return apiResponse.sendSuccess(res, statusCodes.OK, "Integration logs", data);
});
