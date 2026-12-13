import Link from "next/link";
import type { CatalogProduct, ViewMode } from "@/lib/catalog/types";
import { InfiniteProductGrid } from "./infinite-product-grid";

/** The shop's results: the first page, then more as the shopper scrolls. */
export function ProductGrid({
  products,
  total,
  queryString,
  view = "grid",
}: {
  products: CatalogProduct[];
  total: number;
  /** The shop filters, without `page`, for fetching the next pages */
  queryString: string;
  view?: ViewMode;
}) {
  if (!products.length) {
    return (
      <div className="rounded-lg border border-dashed border-border-default bg-bg-surface p-12 text-center">
        <p className="text-body font-semibold text-text-primary">
          Nothing matches those filters
        </p>
        <p className="mt-1 text-small text-text-secondary">
          Try widening the price range, or clearing a facet or two.
        </p>
        <Link
          href="/shop"
          className="mt-4 inline-flex text-small font-medium text-text-brand transition-opacity duration-150 hover:opacity-80"
        >
          Clear all filters
        </Link>
      </div>
    );
  }

  return <InfiniteProductGrid initial={products} total={total} queryString={queryString} view={view} />;
}
