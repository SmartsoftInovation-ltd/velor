const { asynchandeler } = require("../lib/asyncHandeler");
const { apiResponse } = require("../utils/apiResponse");
const { customError } = require("../lib/CustomError");
const { statusCodes } = require("../constant/constant");
const { getTenantId } = require("../tenancy/context");
const settings = require("../settings/settings.service");
const { SECTIONS } = require("../settings/definitions");
const { describeSections } = require("../settings/schema");
const { runSettingsTest } = require("../settings/testers");
const { logAudit } = require("../service/audit.service");
const integrationState = require("../service/couriers/courierIntegrationState.service");
const { createPauseStore } = require("../service/couriers/courierPauseStore");
const { getProvider } = require("../service/couriers/providers");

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

const viewOf = async (courier) => {
  const tenantId = getTenantId();
  const [masked, features] = await Promise.all([
    settings.getMaskedSettings(tenantId),
    settings.getFeatures(tenantId),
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
  };
};

// @desc  The store's courier connection: form schema, masked values, status
exports.getCourierSettings = asynchandeler(async (req, res) => {
  const courier = sectionOr404(req.params.courier);
  return apiResponse.sendSuccess(res, statusCodes.OK, "Courier settings", await viewOf(courier));
});

// @desc  Save the store's courier keys. Secrets are never sent back.
exports.saveCourierSettings = asynchandeler(async (req, res) => {
  const courier = sectionOr404(req.params.courier);
  const result = await settings.updateSection(getTenantId(), courier, req.body, {
    allowedFields: ownerFields(courier),
    updatedBy: req.user?._id || null,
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

  return apiResponse.sendSuccess(res, statusCodes.OK, "Courier settings saved", await viewOf(courier));
});

// @desc  Test the saved keys against the courier (Steadfast: read the balance)
exports.testCourierSettings = asynchandeler(async (req, res) => {
  const courier = sectionOr404(req.params.courier);
  const values = (await settings.getSettings(getTenantId()))[courier];
  const result = await runSettingsTest(courier, values, { onAccountEvent: integrationState.accountEventHandler(courier) });
  if (result.ok) await integrationState.recordSuccess(courier);
  return apiResponse.sendSuccess(res, statusCodes.OK, result.ok ? "Connection OK" : "Connection failed", result);
});
