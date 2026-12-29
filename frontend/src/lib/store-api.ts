import { cache } from "react";

/**
 * Talking to the ECOMPOS API as one store.
 *
 * One storefront build serves every seller. The API tells them apart by the
 * domain the shopper typed, so every call carries `x-tenant-host`: the Host
 * the page request arrived on. The shopper cannot choose it. Traefik only
 * routes a request to this app when its Host is a domain added here, and the
 * header is set on this server, never in the browser.
 *
 * Framework-free: callers pass the request headers in (`await headers()` in a
 * Server Component or Server Action), so nothing here imports next/*.
 */

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "0.0.0.0"]);

/**
 * The store domain for a request. On localhost there is no real domain, so
 * DEV_TENANT_HOST names the store to preview (e.g. mysmartsoftinnovation.com).
 */
export function storeHostFrom(requestHeaders: Headers): string {
  const host = requestHeaders.get("host")?.toLowerCase().replace(/:\d+$/, "") ?? "";
  if (!host || LOCAL_HOSTS.has(host)) return process.env.DEV_TENANT_HOST?.trim().toLowerCase() ?? "";
  return host;
}

/**
 * The address this request came in on, for links that must be absolute. Unlike
 * storeHostFrom it stays on localhost in development. The proxy says whether the
 * shopper used https; with no proxy in front, a real domain still means https.
 */
export function requestOrigin(requestHeaders: Headers): string | undefined {
  const host = requestHeaders.get("host")?.toLowerCase();
  if (!host) return undefined;
  const local = LOCAL_HOSTS.has(host.replace(/:\d+$/, ""));
  const proto = requestHeaders.get("x-forwarded-proto")?.split(",")[0].trim() || (local ? "http" : "https");
  try {
    return new URL(`${proto}://${host}`).origin;
  } catch {
    return undefined;
  }
}

const API_TIMEOUT_MS = Number(process.env.API_TIMEOUT_MS) || 10_000;

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

// The API's base URL including /api/v1. In Docker, use the internal service
// address so the public API can strip `x-tenant-host` from outside callers.
function apiUrl(): string {
  const url = process.env.API_URL;
  if (!url) throw new Error("API_URL is not set");
  return url.replace(/\/+$/, "");
}

/**
 * Proves to the API that a call comes from this server, which earns it the
 * per-store rate limit instead of one shared by everyone on this server's IP.
 * Server-only: never sent to or readable by the browser.
 */
function storefrontKey(): Record<string, string> {
  const key = process.env.STOREFRONT_API_KEY?.trim();
  return key ? { "x-storefront-key": key } : {};
}

/**
 * Calls the API as the store at `tenantHost`. Never cached across requests:
 * Next's fetch cache is keyed by URL alone, so a cached answer would serve one
 * shop's data on another shop's domain.
 */
export async function apiFetch<T>(tenantHost: string, path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${apiUrl()}${path}`, {
    ...init,
    // A hung API must not hang the page, nor every visitor waiting on the same
    // shared call (apiFetchShared): give up and let the caller's fallback show
    signal: init.signal ?? AbortSignal.timeout(API_TIMEOUT_MS),
    cache: "no-store",
    headers: { ...init.headers, "x-tenant-host": tenantHost, ...storefrontKey() },
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(body?.message ?? `API ${res.status}`, res.status);
  return body?.data as T;
}

/**
 * How long a store's public data (look, categories, catalogue, banners) is
 * reused before the API is asked again. Every page render asks for these, so
 * without it each visitor costs the API several calls, and a crawler walking
 * the shop's filter links spent the API's rate limit for every shopper at once.
 */
const SHARED_TTL_MS = Number(process.env.STORE_CACHE_TTL_MS) || 30_000;
const SHARED_MAX_ENTRIES = 5_000;

type SharedEntry = { value?: unknown; fresh: number; pending?: Promise<unknown> };
const shared = new Map<string, SharedEntry>();

/**
 * apiFetch for public, shopper-independent GETs, reused across requests for a
 * short while. Keyed by store host and path, so one shop's answer can never
 * reach another shop's domain. Concurrent asks share one call. An error is
 * never stored: while the API is failing, the last good answer is served, and
 * with none the error is thrown as usual.
 */
export async function apiFetchShared<T>(tenantHost: string, path: string): Promise<T> {
  const key = `${tenantHost}\n${path}`;
  const entry = shared.get(key);
  if (entry && "value" in entry && entry.fresh > Date.now()) return entry.value as T;
  if (entry?.pending) return entry.pending as Promise<T>;

  const pending = apiFetch<T>(tenantHost, path).then(
    (value) => {
      shared.delete(key);
      shared.set(key, { value, fresh: Date.now() + SHARED_TTL_MS });
      if (shared.size > SHARED_MAX_ENTRIES) shared.delete(shared.keys().next().value!);
      return value;
    },
    (error) => {
      const current = shared.get(key);
      if (current && "value" in current) {
        // Stale beats nothing; try again after a short pause, not on every render
        current.pending = undefined;
        current.fresh = Date.now() + Math.min(SHARED_TTL_MS, 5_000);
        return current.value as T;
      }
      shared.delete(key);
      throw error;
    },
  );
  shared.set(key, { ...entry, fresh: entry?.fresh ?? 0, pending });
  return pending;
}

/** `id` is the tenant id: the browser keys its cart and wishlist by it */
export type Store = {
  id: string;
  name: string;
  logo: string;
  primaryColor: string;
  secondaryColor: string;
  /** The footer band's color; empty keeps it black */
  footerColor?: string;
  bannerLayout: string;
  cardLayout: string;
  gridColumns: string;
  categoryLayout: string;
  galleryPosition: string;
  thumbnailPosition: string;
  filterLayout: string;
  footerLayout: string;
  buttonStyle: string;
  menuColor: string;
  menuAlign: string;
  announcementEnabled: string;
  announcementText: string;
} & Partial<StoreContact>;

/**
 * What the seller filled in under Settings → Site Information. Optional: a
 * field the API does not send, or the seller left empty, is simply not shown.
 */
export type StoreContact = {
  slogan: string;
  businessType: string;
  address: string;
  phone: string;
  secondaryPhone: string;
  email: string;
  businessHours: string;
  googleMapLink: string;
  facebookLink: string;
  instagramLink: string;
  whatsappLink: string;
  messengerLink: string;
  youtubeLink: string;
  twitterLink: string;
  linkedinLink: string;
  /** Site Information's "Footer Text", for the copyright line */
  footerText: string;
};

/**
 * The store's name, logo and look, or null when the API cannot be reached or the
 * domain belongs to no store. Deduplicated per render: header and footer both ask.
 */
export const getStore = cache(async (tenantHost: string): Promise<Store | null> => {
  if (!tenantHost) return null;
  try {
    return await apiFetchShared<Store>(tenantHost, "/shop/store");
  } catch {
    return null;
  }
});
