// Which courier books an order (D2) and what the Book modal may offer (GET /shipments/couriers).
// No provider names are branched on: a courier counts when its settings section is enabled and
// complete (the same check getCourierContext makes), and its own capabilities decide the rest.
const { getTenantId } = require("../../tenancy/context");
const settings = require("../../settings/settings.service");
const { courierContextFrom } = require("../../integrations/config");
const { customError } = require("../../lib/CustomError");
const { getProvider, hasProvider, listProviders } = require("./providers");

// The courier an old client (one that sends no provider) has always booked with
const DEFAULT_PROVIDER = "steadfast";

const notConfigured = (name) => settings.featureNotConfigured("COURIER_NOT_CONFIGURED", `${name} courier`);

// Registered couriers whose settings section is enabled and complete, in registry order
const enabledProviders = async (tenantId) => {
  const features = await settings.getFeatures(tenantId);
  const couriers = features.couriers || {};
  return listProviders().filter((name) => couriers[name] === true);
};

// The fallback when the request names no courier: Steadfast when enabled, else the only one
const defaultOf = (enabled) => {
  if (enabled.includes(DEFAULT_PROVIDER)) return DEFAULT_PROVIDER;
  return enabled.length === 1 ? enabled[0] : null;
};

/**
 * The courier for one booking (D2): the requested one when it is enabled and configured,
 * otherwise Steadfast when enabled, else the only enabled courier. Throws 422
 * COURIER_NOT_CONFIGURED when the requested courier is not usable or none can be chosen.
 */
const resolveProvider = async (requested) => {
  const tenantId = getTenantId();
  const enabled = await enabledProviders(tenantId);
  if (requested != null && requested !== "") {
    const name = String(requested).trim().toLowerCase();
    if (!hasProvider(name) || !enabled.includes(name)) throw notConfigured(name);
    return name;
  }
  const name = defaultOf(enabled);
  if (name) return name;
  // Nothing connected: the same answer Steadfast-only stores always got
  if (enabled.length === 0) throw notConfigured(DEFAULT_PROVIDER);
  throw new customError("Choose a courier: this store has no default courier", 422, "COURIER_NOT_CONFIGURED");
};

// Booking defaults for a courier with pickup stores (Pathao), from the store's settings
const defaultsFor = (ctx) => ({
  storeId: ctx.storeId ? String(ctx.storeId) : null,
  weightKg: ctx.options?.defaultWeightKg ?? 0.5,
  itemType: ctx.options?.defaultItemType ?? "parcel",
  deliverySpeed: ctx.options?.defaultDeliverySpeed ?? "normal",
});

/**
 * The couriers this store can book with, for the Book modal. Never a credential: only the
 * label, capabilities, environment and booking defaults.
 */
const connectedCouriers = async () => {
  const tenantId = getTenantId();
  const enabled = await enabledProviders(tenantId);
  if (enabled.length === 0) return [];
  const values = await settings.getSettings(tenantId);
  const fallback = defaultOf(enabled);
  return enabled.map((name) => {
    const provider = getProvider(name);
    const capabilities = provider.capabilities();
    const ctx = courierContextFrom(name, tenantId, values);
    return {
      provider: name,
      label: provider.label,
      capabilities,
      environment: ctx.environment ?? null,
      isDefault: name === fallback,
      defaults: capabilities.stores ? defaultsFor(ctx) : null,
    };
  });
};

module.exports = { resolveProvider, connectedCouriers, DEFAULT_PROVIDER };
