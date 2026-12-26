import { apiFetch, apiFetchShared } from "@/lib/store-api";
import { isEmail, isPhone, normalizePhone } from "@/lib/shopper-auth";

/**
 * Checkout against the ECOMPOS API (`/shop/*`). The browser's figures are a
 * preview only: the API prices the cart, the delivery and the coupon itself,
 * and the gateway is opened for the amount the API computed.
 */

export type DeliveryOption = { _id: string; name: string; charge: number; description: string };

export type PaymentMethod = "cod" | "sslcommerz";

export type CheckoutInput = {
  fullName: string;
  phone: string;
  email: string;
  city: string;
  address: string;
  deliveryChargeId: string;
  paymentMethod: PaymentMethod;
  couponCode: string;
};

export type CheckoutField = "email" | "fullName" | "phone" | "address" | "city" | "deliveryChargeId";

/** What is wrong with the form, keyed by field; empty when it can be sent */
export function checkoutProblems(input: CheckoutInput, deliveryRequired: boolean) {
  const problems: Partial<Record<CheckoutField, string>> = {};
  if (input.fullName.trim().length < 2) problems.fullName = "আপনার পূর্ণ নাম লিখুন।";
  if (!isPhone(input.phone)) problems.phone = "১১ ডিজিটের মোবাইল নাম্বার দিন, যেমন 01712345678।";
  if (input.email.trim() && !isEmail(input.email)) problems.email = "সঠিক ইমেইল ঠিকানা দিন।";
  if (input.address.trim().length < 5) problems.address = "আপনার ঠিকানা লিখুন।";
  if (!input.city.trim()) problems.city = "জেলা নির্বাচন করুন।";
  if (deliveryRequired && !input.deliveryChargeId) problems.deliveryChargeId = "Choose a delivery option.";
  return problems;
}

/** The `shippingInfo` the API keeps on the order */
export const shippingInfoOf = (input: CheckoutInput) => ({
  fullName: input.fullName.trim(),
  phone: normalizePhone(input.phone),
  email: input.email.trim() || undefined,
  address: input.address.trim(),
  city: input.city.trim(),
});

// The only places the shopper may be sent to pay
const GATEWAY_HOSTS = new Set(["sandbox.sslcommerz.com", "securepay.sslcommerz.com"]);

/** True for an SSLCommerz payment page; anything else is never followed */
export function isGatewayUrl(url: unknown): url is string {
  if (typeof url !== "string") return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && GATEWAY_HOSTS.has(parsed.hostname);
  } catch {
    return false;
  }
}

// GET /shop/delivery-options — empty when the API cannot be reached
export async function getDeliveryOptions(tenantHost: string): Promise<DeliveryOption[]> {
  if (!tenantHost) return [];
  try {
    return (await apiFetchShared<{ options: DeliveryOption[] }>(tenantHost, "/shop/delivery-options")).options;
  } catch {
    return [];
  }
}

export type TrackedOrder = {
  invoiceId: string;
  orderStatus: string;
  paymentStatus: "Pending" | "success" | "failed" | "cancelled";
  paymentMethod: PaymentMethod;
  finalAmount: number;
  createdAt: string;
};

// GET /shop/track/:invoiceId — status only, never the address
export async function trackOrder(tenantHost: string, invoiceId: string): Promise<TrackedOrder | null> {
  if (!tenantHost || !/^[A-Za-z0-9-]{3,40}$/.test(invoiceId)) return null;
  try {
    return (await apiFetch<{ order: TrackedOrder }>(tenantHost, `/shop/track/${encodeURIComponent(invoiceId)}`)).order;
  } catch {
    return null;
  }
}
