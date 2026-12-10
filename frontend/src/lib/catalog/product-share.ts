import type { ProductDetail } from "./types";
import { taka } from "@/lib/money";

/**
 * What a product says about itself outside the page: the description in a
 * shared link and the structured data search engines read. Pure.
 */

const DESCRIPTION_LENGTH = 160;

const ENTITIES: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&nbsp;": " ",
};

/** The dashboard's description is rich-text HTML; a link preview shows plain words. */
export function plainText(html: string) {
  return html
    .replace(/<[^>]*>/g, " ")
    .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (entity) => ENTITIES[entity])
    .replace(/\s+/g, " ")
    .trim();
}

/** The same description as paragraphs, so a page can show it without printing its tags. */
export function descriptionBlocks(html: string) {
  return html
    .split(/<br\s*\/?>|<\/(?:p|div|li|h[1-6]|blockquote)>/i)
    .map(plainText)
    .filter(Boolean);
}

function truncate(text: string, length: number) {
  if (text.length <= length) return text;
  const cut = text.slice(0, length - 1);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > length / 2 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}

const priceLabel = (product: Pick<ProductDetail, "price" | "maxPrice">) =>
  `${product.maxPrice > product.price ? "From " : ""}${taka(product.price)}`;

/** "৳1,200 · Soft cotton polo…": the price is what a shopper looks for first. */
export function shareDescription(product: ProductDetail, storeName: string) {
  const about = plainText(product.description) || `Buy ${product.name} from ${storeName}.`;
  const price = priceLabel(product);
  return `${price} · ${truncate(about, DESCRIPTION_LENGTH - price.length - 3)}`;
}

/** schema.org breadcrumb trail, which search results show in place of the URL. */
export function breadcrumbJsonLd(product: ProductDetail, origin: string) {
  const trail = [
    { name: "Home", item: `${origin}/` },
    { name: "Shop", item: `${origin}/shop` },
    ...(product.categoryId
      ? [{ name: product.categoryName, item: `${origin}/shop?category=${encodeURIComponent(product.categoryId)}` }]
      : []),
    { name: product.name, item: `${origin}/product/${product.id}` },
  ];
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: trail.map((crumb, index) => ({ "@type": "ListItem", position: index + 1, ...crumb })),
  };
}

/** schema.org Product, for search results. Absolute image URLs only. */
export function productJsonLd(product: ProductDetail, origin: string) {
  const url = `${origin}/product/${product.id}`;
  const availability = `https://schema.org/${product.stock === "out" ? "OutOfStock" : "InStock"}`;
  const about = plainText(product.description);
  const ranged = product.maxPrice > product.price;

  return {
    "@context": "https://schema.org",
    "@type": "Product",
    name: product.name,
    url,
    image: product.gallery.map((image) => image.src).filter((src) => /^https?:\/\//.test(src)),
    ...(about ? { description: about } : {}),
    ...(product.sku ? { sku: product.sku } : {}),
    ...(product.brand ? { brand: { "@type": "Brand", name: product.brand } } : {}),
    offers: ranged
      ? {
          "@type": "AggregateOffer",
          priceCurrency: "BDT",
          lowPrice: product.price,
          highPrice: product.maxPrice,
          availability,
          url,
        }
      : { "@type": "Offer", priceCurrency: "BDT", price: product.price, availability, url },
  };
}
