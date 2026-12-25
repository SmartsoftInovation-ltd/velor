// Per-tenant settings sections. One definition drives validation, storage,
// masking, feature flags and which fields a tenant owner may edit.
//
// Field types: string | uri | email | boolean | number | integer | enum | secret
// required: field must be set while the section is active (see isActive)
// ownerEditable: a tenant owner may change it from the dashboard
// readOnly: shown in the forms but nobody can change it; the default applies

const SECTIONS = {
  general: {
    path: "general",
    isActive: () => true,
    fields: {
      invoicePrefix: { type: "string", pattern: /^[A-Z0-9]{2,8}$/, uppercase: true, default: "INV" },
      // The storefront's brand color; empty keeps the storefront's own default
      primaryColor: { type: "string", pattern: /^#[0-9a-fA-F]{6}$/, default: "" },
      // Second storefront color (Buy Now, sale badges, offer sections, prices);
      // empty follows the primary color
      secondaryColor: { type: "string", pattern: /^#[0-9a-fA-F]{6}$/, default: "" },
      // The storefront footer's background; empty keeps it black
      footerColor: { type: "string", pattern: /^#[0-9a-fA-F]{6}$/, default: "" },
      // How the storefront lays out its banner, product cards and product grids
      bannerLayout: { type: "enum", values: ["split", "full", "boxed"], default: "split" },
      cardLayout: { type: "enum", values: ["standard", "minimal", "overlay", "buy"], default: "buy" },
      gridColumns: { type: "enum", values: ["3", "4", "5"], default: "4" },
      categoryLayout: { type: "enum", values: ["image", "round", "card", "name"], default: "image" },
      galleryPosition: { type: "enum", values: ["left", "right"], default: "left" },
      thumbnailPosition: { type: "enum", values: ["side", "bottom"], default: "side" },
      filterLayout: { type: "enum", values: ["left", "right", "popup"], default: "left" },
      footerLayout: { type: "enum", values: ["full", "compact"], default: "full" },
      buttonStyle: { type: "enum", values: ["solid", "flat", "outline"], default: "solid" },
      menuColor: { type: "enum", values: ["sunken", "surface", "brand", "inverse"], default: "sunken" },
      menuAlign: { type: "enum", values: ["left", "center"], default: "left" },
      announcementEnabled: { type: "enum", values: ["off", "on"], default: "off" },
      announcementText: { type: "string", pattern: /^.{0,120}$/, default: "" },
      orderHotline: { type: "string", pattern: /^(\+8801|01)\d{9}$/, default: "", ownerEditable: true },
      facebookUrl: { type: "uri", default: "", ownerEditable: true },
      storefrontUrl: { type: "uri", default: "" },
      currency: { type: "string", default: "BDT" },
      timezone: { type: "string", default: "Asia/Dhaka" },
    },
  },
  sms: {
    path: "sms",
    isActive: (s) => s.enabled,
    fields: {
      enabled: { type: "boolean", default: false },
      provider: { type: "enum", values: ["bulksmsbd"], default: "bulksmsbd", readOnly: true },
      // Every seller uses the same BulkSMSBD endpoints, so they are fixed: only
      // the account (API key, sender ID) differs from store to store.
      apiUrl: { type: "uri", default: "http://bulksmsbd.net/api/smsapi", required: true, readOnly: true },
      balanceUrl: { type: "uri", default: "http://bulksmsbd.net/api/getBalanceApi", readOnly: true },
      apiKey: { type: "secret", required: true },
      senderId: { type: "string", default: "", required: true },
    },
  },
  email: {
    path: "email",
    isActive: (s) => s.mode === "smtp",
    fields: {
      // Every store sends through its own mail server. The platform mailbox is
      // not an option: a store's email must come from the store.
      mode: { type: "enum", values: ["smtp", "disabled"], default: "smtp" },
      fromName: { type: "string", default: "" },
      fromEmail: { type: "email", default: "" },
      smtpHost: { type: "string", default: "smtp.gmail.com", required: true },
      // Free-form so an unusual provider port still works; the dashboard offers
      // 587 and 465 as the two that matter.
      smtpPort: { type: "integer", min: 1, max: 65535, default: 587 },
      smtpSecure: { type: "boolean", default: false },
      smtpUser: { type: "string", default: "", required: true },
      smtpPassword: { type: "secret", required: true },
    },
  },
  sslcommerz: {
    path: "payment/sslcommerz",
    isActive: (s) => s.enabled,
    fields: {
      enabled: { type: "boolean", default: false },
      isLive: { type: "boolean", default: false },
      storeId: { type: "string", default: "", required: true },
      storePassword: { type: "secret", required: true },
    },
  },
  pathao: {
    path: "couriers/pathao",
    isActive: (s) => s.enabled,
    fields: {
      enabled: { type: "boolean", default: false },
      baseUrl: { type: "uri", default: "", required: true },
      clientId: { type: "string", default: "", required: true },
      clientSecret: { type: "secret", required: true },
      username: { type: "string", default: "", required: true },
      password: { type: "secret", required: true },
      storeId: { type: "string", default: "", required: true },
      webhookSecret: { type: "secret" },
    },
  },
  steadfast: {
    path: "couriers/steadfast",
    isActive: (s) => s.enabled,
    fields: {
      // The seller connects their own Steadfast account from Courier Settings;
      // the base URL and webhook token stay with the platform
      enabled: { type: "boolean", default: false, ownerEditable: true },
      baseUrl: { type: "uri", default: "https://portal.packzy.com/api/v1", required: true },
      apiKey: { type: "secret", required: true, ownerEditable: true },
      secretKey: { type: "secret", required: true, ownerEditable: true },
      webhookToken: { type: "secret" },
      // W1/S4: the token before the last rotation stays valid for 48 h; both are platform-only (the
      // seller rotates through POST /courier/settings/steadfast/webhook-token, never through PATCH)
      webhookTokenPrevious: { type: "secret" },
      // When S4 last rotated: written only by code (`internal`), so nobody can stretch the 48 h grace
      // by editing it; the webhook reads it through settings.getInternalValues
      webhookTokenRotatedAt: { type: "string", internal: true },
      // R7: one-way fingerprint of apiKey, so one key cannot connect two stores. `internal`: written only
      // by code (courierSettings.controller), never read back, patched, masked or described to a client.
      keyHash: { type: "string", internal: true },
      // The seller edits the three booking defaults (note, delivery type, earliest bookable status);
      // the rollout flag and the safety switch stay with the platform; the seller also owns the automatic order status switch
      courierV2: { type: "boolean", default: false }, // ADR-009 rollout flag; /shipments answers 404 while off
      bookingEnabled: { type: "boolean", default: true }, // UAT safety switch; false -> 503 COURIER_DISABLED
      defaultNote: { type: "string", pattern: /^[^\r\n]{0,200}$/, default: "", ownerEditable: true }, // put before the order note
      defaultDeliveryType: { type: "enum", values: ["home", "hub"], default: "home", ownerEditable: true },
      bookableFrom: { type: "enum", values: ["confirmed", "packaging", "courier_pending"], default: "confirmed", ownerEditable: true }, // Q3 default
      autoUpdateOrderStatus: { type: "boolean", default: false, ownerEditable: true }, // Q3: off until the seller turns it on
    },
  },
  cloudinary: {
    path: "cloudinary",
    isActive: (s) => s.enabled,
    fields: {
      enabled: { type: "boolean", default: false },
      cloudName: { type: "string", pattern: /^[a-z0-9_-]+$/i, default: "", required: true },
      apiKey: { type: "string", pattern: /^\d+$/, default: "", required: true },
      apiSecret: { type: "secret", required: true },
    },
  },
};

module.exports = { SECTIONS };
