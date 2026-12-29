import { cache } from "react";
import { apiFetchShared } from "@/lib/store-api";

export type ShopCategory = {
  id: string;
  name: string;
  href: string;
  image: string;
  alt: string;
};

// The fields the storefront reads from GET /categories-active
type ApiCategory = {
  _id: string;
  name: string;
  slug: string;
  image?: { url?: string };
};

// Shown until the seller uploads a category photo
const NO_IMAGE = "/image-fallback.svg";

const toShopCategory = (category: ApiCategory): ShopCategory => ({
  id: category._id,
  name: category.name,
  href: `/shop?category=${encodeURIComponent(category.slug)}`,
  image: category.image?.url || NO_IMAGE,
  alt: category.name,
});

/**
 * The store's active categories, newest first. An unreachable API yields an
 * empty list so the home page still renders without the section.
 */
export async function getShopCategories(tenantHost: string): Promise<ShopCategory[]> {
  if (!tenantHost) return [];
  try {
    const data = await apiFetchShared<{ categories: ApiCategory[] }>(tenantHost, "/categories-active");
    return data.categories.map(toShopCategory);
  } catch {
    return [];
  }
}

export type MenuCategory = {
  id: string;
  name: string;
  href: string;
  /** The category's photo, if the seller uploaded one */
  image?: string;
  subcategories: { id: string; name: string; href: string }[];
};

// The fields the storefront reads from GET /subcategories-active
type ApiSubcategory = {
  _id: string;
  name: string;
  slug: string;
  category?: { _id: string } | null;
};

/**
 * The nav's category menu: every active category with its active
 * subcategories, each linking to the shop filtered by it. Two calls the API
 * caches, made once per request however many places ask. An unreachable API
 * yields an empty menu, so the nav still renders without it.
 */
export const getMenuCategories = cache(async (tenantHost: string): Promise<MenuCategory[]> => {
  if (!tenantHost) return [];
  try {
    const [{ categories }, { subCategories }] = await Promise.all([
      apiFetchShared<{ categories: ApiCategory[] }>(tenantHost, "/categories-active"),
      apiFetchShared<{ subCategories: ApiSubcategory[] }>(tenantHost, "/subcategories-active"),
    ]);
    return categories.map((category) => {
      const base = `/shop?category=${encodeURIComponent(category.slug)}`;
      return {
        id: category._id,
        name: category.name,
        href: base,
        image: category.image?.url || undefined,
        subcategories: subCategories
          .filter((sub) => sub.category?._id === category._id)
          .map((sub) => ({ id: sub._id, name: sub.name, href: `${base}&subcategory=${encodeURIComponent(sub.slug)}` })),
      };
    });
  } catch {
    return [];
  }
});
