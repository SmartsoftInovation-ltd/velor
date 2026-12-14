import { cleanRichText, isBlankRichText } from "@/lib/rich-text";
import { apiFetch, ApiError } from "@/lib/store-api";
import { getStoreProducts, NO_IMAGE, toCatalogProduct, toVariant, type ApiProduct } from "./storefront";
import { variantLabel } from "./item-snapshot";
import type { CatalogProduct, ProductDetail, Review } from "./types";

function specs(p: ApiProduct) {
  const rows = [
    { label: "Brand", value: p.brand?.name ?? "" },
    { label: "Category", value: [p.category?.name, p.subcategory?.name].filter(Boolean).join(" / ") },
    { label: "Colours", value: p.colors.join(", ") },
    { label: "Sizes", value: p.sizes.join(", ") },
    { label: "Warranty", value: p.warrantyInformation },
    { label: "Shipping", value: p.shippingInformation },
  ];
  return rows.filter((row) => row.value);
}

/**
 * Each variant's specifications, cleaned. Variants with the same text share one
 * entry, and text the product already shows is not repeated.
 */
function variantSpecifications(p: ApiProduct, productHtml: string) {
  const byHtml = new Map<string, string[]>();
  for (const v of p.variants) {
    if (!v.specifications || isBlankRichText(v.specifications)) continue;
    const html = cleanRichText(v.specifications);
    if (!html || html === productHtml) continue;
    byHtml.set(html, [...(byHtml.get(html) ?? []), variantLabel(v)]);
  }
  return [...byHtml].map(([html, labels]) => ({ label: labels.join(", "), html }));
}

function buildDetail(p: ApiProduct): ProductDetail {
  const variants = p.variants.map(toVariant);
  // Rich-text HTML from the dashboard; the API does not clean this field, so it is cleaned here
  const specificationsHtml = isBlankRichText(p.specifications) ? "" : cleanRichText(p.specifications);
  const gallery = (p.gallery.length ? p.gallery : [NO_IMAGE]).map((src, i) => ({
    src,
    alt: i === 0 ? p.name : `${p.name}, photo ${i + 1}`,
  }));

  return {
    ...toCatalogProduct(p),
    sku: p.variants.length === 1 ? p.variants[0].sku || p.sku : p.sku,
    description: p.description,
    specificationsHtml,
    variantSpecifications: variantSpecifications(p, specificationsHtml),
    specs: specs(p),
    gallery,
    stockCount: p.stock,
    // Sizes that every variant carrying them has sold out of
    soldOutSizes: p.sizes.filter((size) => {
      const withSize = p.variants.filter((v) => v.size === size);
      return withSize.length > 0 && withSize.every((v) => v.stock <= 0);
    }),
    maxPrice: p.maxPrice,
    variants,
    sizeChart: p.sizeChart ?? null,
    categoryName: p.category?.name ?? "",
  };
}

/** One product of the store at `tenantHost` (GET /shop/products/:slug), or undefined. */
export async function getProduct(tenantHost: string, slug: string): Promise<ProductDetail | undefined> {
  if (!tenantHost) return undefined;
  try {
    const data = await apiFetch<{ product: ApiProduct }>(tenantHost, `/shop/products/${encodeURIComponent(slug)}`);
    return buildDetail(data.product);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return undefined;
    throw error;
  }
}

type ApiReview = { _id: string; author: string; rating: number; title: string; body: string; createdAt: string };

/** A product's published reviews, newest first (GET /shop/products/:slug/reviews). None on failure. */
export async function getReviews(tenantHost: string, slug: string): Promise<Review[]> {
  if (!tenantHost) return [];
  try {
    const data = await apiFetch<{ reviews: ApiReview[] }>(tenantHost, `/shop/products/${encodeURIComponent(slug)}/reviews`);
    return data.reviews.map((r) => ({
      id: r._id,
      author: r.author,
      rating: r.rating,
      date: r.createdAt.slice(0, 10),
      title: r.title,
      body: r.body,
    }));
  } catch {
    return [];
  }
}

/** Up to four other products from the same category. */
export async function getRelatedProducts(tenantHost: string, product: ProductDetail): Promise<CatalogProduct[]> {
  const all = await getStoreProducts(tenantHost);
  return all
    .map(toCatalogProduct)
    .filter((item) => item.id !== product.id && item.categoryId === product.categoryId)
    .slice(0, 4);
}
