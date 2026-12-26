const axios = require("axios");
const nodemailer = require("nodemailer");
const SSLCommerzPayment = require("sslcommerz-lts");
const cloudinary = require("cloudinary").v2;
const { SECTIONS } = require("./definitions");
const { createSteadfastClient } = require("../service/couriers/providers/steadfast/steadfastClient");

// Live credential checks for "Test" buttons in the platform console.
// Each tester receives the decrypted section and returns a small, secret-free detail.

const isEmpty = (value) => value === undefined || value === null || value === "";

const STEADFAST_REJECTIONS = {
  401: "Steadfast rejected the API key or secret key. Check both in the Steadfast portal (Tools > API) before testing again.",
  403: "Steadfast says this account is inactive or its KYC needs to be submitted. Finish it in the Steadfast portal.",
  429: "Steadfast has paused this key after too many attempts. Wait 60 minutes, then test again.",
};

const TESTERS = {
  sms: async (s) => {
    const { data } = await axios.get(s.balanceUrl || "http://bulksmsbd.net/api/getBalanceApi", { params: { api_key: s.apiKey } });
    if (data?.error) throw new Error(String(data.error));
    return data;
  },

  email: async (s) => {
    if (s.mode !== "smtp") throw new Error("Email is disabled");
    await nodemailer
      .createTransport({ host: s.smtpHost, port: s.smtpPort, secure: s.smtpSecure, auth: { user: s.smtpUser, pass: s.smtpPassword } })
      .verify();
    return { mode: s.mode };
  },

  sslcommerz: async (s) => {
    const sslcz = new SSLCommerzPayment(s.storeId, s.storePassword, s.isLive);
    const response = await sslcz.init({
      total_amount: 10,
      currency: "BDT",
      tran_id: `TEST-${Date.now()}`,
      success_url: "https://example.com/success",
      fail_url: "https://example.com/fail",
      cancel_url: "https://example.com/cancel",
      cus_name: "Connection Test",
      cus_email: "customer@example.com",
      cus_add1: "Dhaka",
      cus_phone: "01700000000",
      shipping_method: "NO",
      product_name: "Connection test",
      product_category: "Test",
      product_profile: "general",
    });
    if (response?.status !== "SUCCESS") throw new Error(response?.failedreason || "SSLCommerz rejected the store credentials");
    return { isLive: s.isLive };
  },

  pathao: async (s, { tenantId = null, onAccountEvent = null } = {}) => {
    // Through the provider, so the test honours the token cache and the pause, and the host
    // follows the environment (never a stored URL). The caller holds the decrypted section.
    const { courierContextFrom } = require("../integrations/config");
    const { pathaoProvider } = require("../service/couriers/providers/pathao/pathaoProvider");
    const reject = (message, reason) => Object.assign(new Error(scrub(String(message), s, "pathao")), { reason });
    const r = await pathaoProvider.testConnection(courierContextFrom("pathao", tenantId, { pathao: s }));
    if (r.ok) {
      // Counts only: never the store list or a token
      return { tokenIssued: true, storeFound: true, storeActive: true, storeCount: r.detail.stores.length };
    }
    const code = r.error?.code;
    if (r.status === "auth_failed") {
      onAccountEvent?.({ type: "auth_failed" });
      throw reject(r.message, "AUTH_FAILED");
    }
    if (code === "COURIER_ACCOUNT_RESTRICTED") {
      onAccountEvent?.({ type: "restricted" });
      throw reject(r.message, "RESTRICTED");
    }
    if (code === "COURIER_RATE_LIMITED") throw reject(r.message, "RATE_LIMITED");
    if (r.status === "store_missing") throw reject(r.message, s.storeId ? "STORE_MISSING" : "NO_STORE");
    if (r.status === "store_inactive") throw reject(r.message, "STORE_INACTIVE");
    throw reject(r.message, "UNREACHABLE");
  },

  steadfast: async (s, { onAccountEvent = null } = {}) => {
    // Through the courier client so the test honours the key pause and records health.
    // Steadfast locks a key for 60 minutes after 10 failures in 5 minutes, so a
    // rejection must say "check the keys", never "try again".
    const reject = (message, reason, extra = {}) => Object.assign(new Error(message), { reason, ...extra });
    let env;
    try {
      env = await createSteadfastClient({
        baseUrl: s.baseUrl,
        apiKey: s.apiKey,
        secretKey: s.secretKey,
        onAccountEvent,
      }).getBalance();
    } catch (error) {
      if (error.code === "COURIER_AUTH_FAILED") throw reject(STEADFAST_REJECTIONS[401], "AUTH_FAILED");
      if (error.code === "COURIER_ACCOUNT_RESTRICTED") throw reject(STEADFAST_REJECTIONS[403], "RESTRICTED");
      if (error.code === "COURIER_RATE_LIMITED") {
        throw reject(STEADFAST_REJECTIONS[429], "RATE_LIMITED", { retryAt: error.data?.retryAt });
      }
      if (error.code === "COURIER_SUSPENDED") {
        throw reject("Steadfast has temporarily suspended this service.", "UNREACHABLE");
      }
      throw error;
    }
    if (!env.ok) throw reject(env.error?.message || "Steadfast rejected the credentials", "UNREACHABLE");
    // A reply without a usable balance is still a working connection
    const balance = Number(env.data?.current_balance);
    return { current_balance: Number.isFinite(balance) ? balance : null };
  },

  cloudinary: async (s) => {
    const result = await cloudinary.api.ping({ cloud_name: s.cloudName, api_key: s.apiKey, api_secret: s.apiSecret });
    return { status: result?.status };
  },
};

// Fields a test can run without (Pathao: the store is picked from the list the test returns)
const OPTIONAL_FOR_TEST = { pathao: ["storeId"] };

const requiredFor = (sectionKey, values) => {
  if (sectionKey === "email" && values.mode !== "smtp") return [];
  const skipped = OPTIONAL_FOR_TEST[sectionKey] || [];
  return Object.entries(SECTIONS[sectionKey].fields)
    .filter(([name, field]) => field.required && !skipped.includes(name) && isEmpty(values[name]))
    .map(([name]) => name);
};

// Provider messages can echo what was sent; never let a secret through
const scrub = (message, values, sectionKey) =>
  Object.entries(SECTIONS[sectionKey].fields)
    .filter(([name, field]) => field.type === "secret" && values[name])
    .reduce((text, [name]) => text.split(values[name]).join("***"), message);

const hasTester = (sectionKey) => Boolean(TESTERS[sectionKey]);

// options reach the tester as its second argument (tenantId, and the account-event listener)
const runSettingsTest = async (sectionKey, values, options = {}) => {
  const missing = requiredFor(sectionKey, values);
  if (missing.length) return { ok: false, error: `Missing ${missing.join(", ")}` };

  try {
    return { ok: true, detail: await TESTERS[sectionKey](values, options) };
  } catch (error) {
    // Cloudinary rejects with a plain { error: { message, http_code } }, not an Error
    const message =
      error.response?.data?.error?.message ||
      error.response?.data?.message ||
      error.error?.message ||
      error.message ||
      "Test failed";
    const failure = { ok: false, error: scrub(String(message), values, sectionKey) };
    if (error.reason) failure.reason = error.reason;
    if (error.retryAt) failure.retryAt = error.retryAt;
    return failure;
  }
};

module.exports = { runSettingsTest, hasTester };
