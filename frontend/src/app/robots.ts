import type { MetadataRoute } from "next";
import { headers } from "next/headers";
import { requestOrigin } from "@/lib/store-api";

/**
 * The shop's filter and sort links. Every combination is its own URL, so a
 * crawler following them never runs out of pages, and each one is a full
 * server render. They carry noindex already; category and brand pages stay
 * crawlable (more than one brand is kept out by the links' rel="nofollow").
 */
const REFINED_SHOP = ["q", "colors", "sizes", "availability", "minPrice", "maxPrice", "rating", "sort", "view"].map(
  (param) => `/shop*${param}=`,
);

/**
 * Per domain, since one build serves every store. Private pages are not blocked
 * here on purpose: they carry noindex, which a crawler can only read if it is
 * allowed to fetch the page.
 */
export default async function robots(): Promise<MetadataRoute.Robots> {
  const origin = requestOrigin(await headers());
  return {
    rules: { userAgent: "*", allow: "/", disallow: ["/api/", ...REFINED_SHOP] },
    sitemap: origin ? `${origin}/sitemap.xml` : undefined,
  };
}
