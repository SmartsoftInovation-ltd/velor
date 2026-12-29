const Tenant = require("../models/platform/tenant.model");
const { getTenantId, isPlatform } = require("../tenancy/context");
const settings = require("../settings/settings.service");
const { customError } = require("../lib/CustomError");
const { pathaoBaseUrl } = require("../service/couriers/providers/pathao/pathaoClient");

// Resolves third-party configuration for the current request.
//
// Inside a tenant context: the tenant's own settings, and nothing else (422 when
// the store has not configured that integration). There is no .env fallback — a
// store must never send through the platform's SMS, SMTP, payment or media account.
//
// The one exception is the platform console itself (runAsPlatform): it has no
// store to read from, so its SMS and email come from .env. Only those two.

const tenantSettings = async () => {
  const tenantId = getTenantId();
  return tenantId ? { tenantId, values: await settings.getSettings(tenantId) } : null;
};

// Raised when code outside any tenant asks for a store integration. Carries the
// tenant plugin's error name so the handler answers 400 TENANT_CONTEXT_REQUIRED.
const noTenantContext = (label) => {
  const error = new Error(`${label} is configured per store; this request has no store context`);
  error.name = "TenancyError";
  return error;
};

const requireTenant = async (label) => {
  const tenant = await tenantSettings();
  if (!tenant) throw noTenantContext(label);
  return tenant;
};

const requireConfigured = async (tenantId, featurePath, code, label) => {
  const features = await settings.getFeatures(tenantId);
  const configured = featurePath.split(".").reduce((obj, key) => obj?.[key], features);
  if (!configured) throw settings.featureNotConfigured(code, label);
};

const getGeneralConfig = async () => {
  const tenant = await requireTenant("Store details");
  const { invoicePrefix, orderHotline, facebookUrl, storefrontUrl } = tenant.values.general;
  return { invoicePrefix, orderHotline, facebookUrl, storefrontUrl };
};

const getInvoicePrefix = async () => (await getGeneralConfig()).invoicePrefix;

// ---- platform accounts (.env), for the platform console only ----

const platformSmsSender = () => ({
  apiUrl: process.env.BULK_SMS_URL,
  apiKey: process.env.BULK_SMS_API_KEY,
  senderId: process.env.BULK_SMS_SENDER_ID,
  balanceUrl: process.env.BULK_SMS_BALANCE_URL || "http://bulksmsbd.net/api/getBalanceApi",
});

const platformMailSender = () => {
  const user = process.env.HOST_MAIL;
  const pass = process.env.HOST_APP_PASSWORD;
  return user && pass ? { user, pass } : null;
};

const formatFrom = (name, address) => (name ? `${name} <${address}>` : address);

const getSmsConfig = async () => {
  if (isPlatform()) return platformSmsSender();

  const tenant = await requireTenant("SMS");
  await requireConfigured(tenant.tenantId, "sms", "SMS_NOT_CONFIGURED", "SMS");
  const { apiUrl, apiKey, senderId, balanceUrl } = tenant.values.sms;
  return { apiUrl, apiKey, senderId, balanceUrl: balanceUrl || "http://bulksmsbd.net/api/getBalanceApi" };
};

// Returns { transport, from }, or null when the platform mail account is unset.
// Replies go to the From address; there is no separate reply-to.
const getMailConfig = async () => {
  if (isPlatform()) {
    const sender = platformMailSender();
    if (!sender) return null;
    return {
      transport: { service: "gmail", auth: sender },
      from: formatFrom(process.env.MAIL_FROM_NAME, sender.user),
    };
  }

  const tenant = await requireTenant("Email");
  const email = tenant.values.email;

  if (email.mode !== "smtp") throw settings.featureNotConfigured("EMAIL_NOT_CONFIGURED", "Email");
  await requireConfigured(tenant.tenantId, "email", "EMAIL_NOT_CONFIGURED", "Email");

  return {
    transport: {
      host: email.smtpHost,
      port: email.smtpPort,
      secure: email.smtpSecure,
      auth: { user: email.smtpUser, pass: email.smtpPassword },
    },
    from: formatFrom(email.fromName, email.fromEmail || email.smtpUser),
  };
};

const getSslCommerzConfig = async () => {
  const tenant = await requireTenant("Online payment");
  await requireConfigured(tenant.tenantId, "sslcommerz", "SSLCOMMERZ_NOT_CONFIGURED", "Online payment");
  const { storeId, storePassword, isLive } = tenant.values.sslcommerz;
  const record = await Tenant.findById(tenant.tenantId).select("webhookKey").lean();
  return {
    storeId,
    storePassword,
    isLive,
    callbackUrls: record ? settings.getWebhookUrls(record).sslcommerz : {},
  };
};

// Merchant-shaped config consumed by PathaoCourier / SteadFastCourier.
// Returns null when the store has no courier context to read (callers then fall
// back to the store's own Merchant document, which is tenant-scoped).
const getCourierConfig = async (provider) => {
  const tenant = await tenantSettings();
  if (!tenant) return null;

  await requireConfigured(tenant.tenantId, `couriers.${provider}`, "COURIER_NOT_CONFIGURED", `${provider} courier`);

  if (provider === "pathao") {
    const s = tenant.values.pathao;
    return {
      tenantId: tenant.tenantId,
      serviceProvider: "pathao",
      merchantID: s.clientId,
      merchantSecret: s.clientSecret,
      baseURL: pathaoBaseUrl(s.environment),
      store_id: s.storeId,
      username: s.username,
      password: s.password,
      webhookSecret: s.webhookSecret,
    };
  }

  if (provider === "steadfast") {
    const s = tenant.values.steadfast;
    return {
      tenantId: tenant.tenantId,
      serviceProvider: "steadfast",
      merchantID: s.apiKey,
      merchantSecret: s.secretKey,
      baseURL: s.baseUrl,
      webhookToken: s.webhookToken,
    };
  }

  throw new Error(`Unknown courier provider: ${provider}`);
};

// Native courier context (CourierProvider ctx + booking options), built from a store's
// settings values. Pure: no I/O, so callers that already hold the values (jobs, tests)
// get the same shape as getCourierContext.
const COURIER_CONTEXT_BUILDERS = {
  steadfast: (tenantId, s) => ({
    tenantId,
    provider: "steadfast",
    baseUrl: s.baseUrl,
    credentials: { apiKey: s.apiKey, secretKey: s.secretKey },
    options: {
      courierV2: s.courierV2 === true,
      bookingEnabled: s.bookingEnabled !== false,
      defaultNote: s.defaultNote || null,
      defaultDeliveryType: s.defaultDeliveryType,
      bookableFrom: s.bookableFrom,
      autoUpdateOrderStatus: s.autoUpdateOrderStatus === true,
    },
  }),
  // PTH-012: the host comes from the environment, never from a stored URL. The store-wide
  // booking options live in the steadfast section (D3); Pathao's kill switch is the env var.
  pathao: (tenantId, s, all = {}) => {
    const store = all.steadfast ?? {};
    return {
      tenantId,
      provider: "pathao",
      environment: s.environment,
      baseUrl: pathaoBaseUrl(s.environment),
      credentials: { clientId: s.clientId, clientSecret: s.clientSecret, username: s.username, password: s.password },
      storeId: s.storeId || null,
      options: {
        defaultWeightKg: s.defaultWeightKg,
        defaultItemType: s.defaultItemType,
        defaultDeliverySpeed: s.defaultDeliverySpeed,
        bulkMode: s.bulkMode,
        bookingEnabled: process.env.COURIER_PATHAO_ENABLED !== "false",
        courierV2: store.courierV2 === true,
        defaultNote: store.defaultNote || null,
        bookableFrom: store.bookableFrom || "confirmed",
        autoUpdateOrderStatus: store.autoUpdateOrderStatus === true,
      },
    };
  },
};

const unknownCourier = (provider) =>
  new customError(`Unknown courier provider: ${provider}`, 422, "COURIER_UNKNOWN_PROVIDER");

const courierContextFrom = (provider, tenantId, values) => {
  if (!Object.hasOwn(COURIER_CONTEXT_BUILDERS, provider)) throw unknownCourier(provider);
  // Builders get the whole values as a third argument for store-wide options.
  return COURIER_CONTEXT_BUILDERS[provider](tenantId, values[provider] || {}, values);
};

// Unlike getCourierConfig it has no null fallback: booking always needs a store, so a
// missing tenant is a TenancyError.
const getCourierContext = async (provider) => {
  const tenant = await requireTenant("Courier");
  if (!Object.hasOwn(COURIER_CONTEXT_BUILDERS, provider)) throw unknownCourier(provider);
  await requireConfigured(tenant.tenantId, `couriers.${provider}`, "COURIER_NOT_CONFIGURED", `${provider} courier`);
  return courierContextFrom(provider, tenant.tenantId, tenant.values);
};

const getCloudinaryConfig = async () => {
  const tenant = await requireTenant("Image storage (Cloudinary)");
  await requireConfigured(tenant.tenantId, "cloudinary", "CLOUDINARY_NOT_CONFIGURED", "Image storage (Cloudinary)");
  const { cloudName, apiKey, apiSecret } = tenant.values.cloudinary;
  return { cloud_name: cloudName, api_key: apiKey, api_secret: apiSecret };
};

module.exports = {
  getGeneralConfig,
  getInvoicePrefix,
  getSmsConfig,
  getMailConfig,
  getSslCommerzConfig,
  getCourierConfig,
  getCourierContext,
  courierContextFrom,
  getCloudinaryConfig,
};
