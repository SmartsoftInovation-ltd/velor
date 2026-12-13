import type { Metadata } from "next";
import { headers } from "next/headers";
import { ActiveFilters } from "@/components/shop/active-filters";
import { Breadcrumb, type Crumb } from "@/components/shop/breadcrumb";
import { FilterSidebar } from "@/components/shop/filter-sidebar";
import { MobileFilters } from "@/components/shop/mobile-filters";
import { ProductGrid } from "@/components/shop/product-grid";
import { SortSelect } from "@/components/shop/sort-select";
import { ViewToggle } from "@/components/shop/view-toggle";
import { buildShopHref, parseShopQuery } from "@/lib/catalog/query-params";
import { getFacetCounts, searchProducts } from "@/lib/catalog/shop";
import { buildTaxonomy, getStoreProducts, toCatalogProduct } from "@/lib/catalog/storefront";
import type { Category, ShopQuery } from "@/lib/catalog/types";
import { shopPageSeo } from "@/lib/catalog/shop-seo";
import { getStore, storeHostFrom } from "@/lib/store-api";

export async function generateMetadata({ searchParams }: PageProps<"/shop">): Promise<Metadata> {
  const query = parseShopQuery(await searchParams);
  const host = storeHostFrom(await headers());
  const [apiProducts, store] = await Promise.all([getStoreProducts(host), getStore(host)]);
  const result = searchProducts(apiProducts.map(toCatalogProduct), query);
  const seo = shopPageSeo(query, buildTaxonomy(apiProducts), result.total, result.pageCount, store?.name || "our shop");

  return {
    title: seo.title,
    description: seo.description,
    alternates: { canonical: seo.canonical },
    robots: seo.indexable ? undefined : { index: false, follow: true },
  };
}

function crumbs(query: ShopQuery, categories: Category[]): Crumb[] {
  const trail: Crumb[] = [{ label: "Home", href: "/" }, { label: "Shop", href: "/shop" }];
  const category = categories.find((item) => item.id === query.category);
  if (!category) return trail;

  trail.push({ label: category.name, href: `/shop?category=${category.id}` });
  const sub = category.subcategories.find((item) => item.id === query.subcategory);
  if (sub) trail.push({ label: sub.name });
  return trail;
}

function activeCount(query: ShopQuery) {
  return (
    (query.category ? 1 : 0) +
    (query.brands?.length ?? 0) +
    (query.colors?.length ?? 0) +
    (query.sizes?.length ?? 0) +
    (query.availability?.length ?? 0) +
    (query.minPrice !== undefined || query.maxPrice !== undefined ? 1 : 0) +
    (query.minRating !== undefined ? 1 : 0)
  );
}

function heading(query: ShopQuery, categories: Category[]) {
  if (query.q) return `Results for “${query.q}”`;
  const category = categories.find((item) => item.id === query.category);
  if (!category) return "All products";
  const sub = category.subcategories.find((item) => item.id === query.subcategory);
  return sub ? sub.name : category.name;
}

export default async function ShopPage({ searchParams }: PageProps<"/shop">) {
  const query = parseShopQuery(await searchParams);
  // The store's whole active catalogue, filtered and counted here (see shop.ts)
  const apiProducts = await getStoreProducts(storeHostFrom(await headers()));
  const all = apiProducts.map(toCatalogProduct);
  const taxonomy = buildTaxonomy(apiProducts);
  // Infinite scroll: the server renders the first page, the grid fetches the rest
  const result = searchProducts(all, { ...query, page: 1 });
  const counts = getFacetCounts(all, query);
  const queryString = buildShopHref(query, { page: undefined }).split("?")[1] ?? "";

  return (
    <main className="container py-6">
      {/* The breadcrumb carries the page's identity visually, but a document
          still needs one h1 — hence the visually hidden heading. */}
      <h1 className="sr-only">{heading(query, taxonomy.categories)}</h1>

      <div className="mb-6">
        <Breadcrumb items={crumbs(query, taxonomy.categories)} />
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[17rem_1fr] filter-right:lg:grid-cols-[1fr_17rem] filter-popup:lg:grid-cols-1">
        <div className="hidden lg:block filter-right:lg:order-2 filter-popup:lg:hidden">
          <FilterSidebar query={query} counts={counts} taxonomy={taxonomy} />
        </div>

        <div className="min-w-0 space-y-5">
          {/* One row on a phone too: the filters button shrinks to its icon,
              the sort fills what is left, and the count is shortened. */}
          <div className="flex items-center gap-2 rounded-lg border border-border-subtle bg-bg-surface px-3 py-3 sm:flex-wrap sm:gap-3 sm:px-4">
            <MobileFilters activeCount={activeCount(query)} resultCount={result.total}>
              <FilterSidebar query={query} counts={counts} taxonomy={taxonomy} bare />
            </MobileFilters>

            <SortSelect query={query} />

            <p className="ml-auto shrink-0 text-caption whitespace-nowrap text-text-secondary max-[359px]:hidden sm:text-small">
              {result.total ? (
                `${result.total} ${result.total === 1 ? "product" : "products"}`
              ) : query.q ? (
                `No products match “${query.q}”`
              ) : (
                "No products match these filters"
              )}
            </p>

            <ViewToggle query={query} />
          </div>

          <ActiveFilters query={query} taxonomy={taxonomy} />

          {/* Keyed on the filters: a new query starts the scroll over */}
          <ProductGrid
            key={queryString}
            products={result.products}
            total={result.total}
            queryString={queryString}
            view={query.view}
          />
        </div>
      </div>
    </main>
  );
}
