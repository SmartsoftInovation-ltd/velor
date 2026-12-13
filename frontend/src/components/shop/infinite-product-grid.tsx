"use client";

import { useEffect, useRef, useState } from "react";
import { ProductCard } from "@/components/home/product-card";
import type { CatalogProduct, ViewMode } from "@/lib/catalog/types";
import { ProductRow } from "./product-row";

type Props = {
  /** The first page, rendered on the server */
  initial: CatalogProduct[];
  total: number;
  /** The shop filters as a query string, without `page` */
  queryString: string;
  view?: ViewMode;
};

type Batch = { products: CatalogProduct[]; hasMore: boolean };

/**
 * The shop grid with infinite scroll: the server renders the first page, and
 * each later page is fetched from /api/shop-products as the shopper nears the
 * end. Only one page is ever in flight, and a filter change remounts this
 * (the page keys it on the query) so stale batches are dropped.
 */
export function InfiniteProductGrid({ initial, total, queryString, view = "grid" }: Props) {
  const [products, setProducts] = useState(initial);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(initial.length < total);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(false);
  const sentinel = useRef<HTMLDivElement>(null);
  const controller = useRef<AbortController | null>(null);

  const loadNext = async () => {
    if (loading || !hasMore) return;
    setLoading(true);
    setFailed(false);
    controller.current = new AbortController();
    try {
      const search = new URLSearchParams(queryString);
      search.set("page", String(page + 1));
      const res = await fetch(`/api/shop-products?${search}`, { signal: controller.current.signal });
      if (!res.ok) throw new Error(String(res.status));
      const batch = (await res.json()) as Batch;
      // A product sold between two batches can shift the list: skip repeats
      setProducts((current) => {
        const seen = new Set(current.map((product) => product.id));
        return [...current, ...batch.products.filter((product) => !seen.has(product.id))];
      });
      setPage((current) => current + 1);
      setHasMore(batch.hasMore && batch.products.length > 0);
    } catch (error) {
      if ((error as Error).name !== "AbortError") setFailed(true);
    } finally {
      setLoading(false);
    }
  };

  // Re-observed after every batch: a sentinel still in view would not fire again
  useEffect(() => {
    const node = sentinel.current;
    if (!node || failed) return;
    const observer = new IntersectionObserver(([entry]) => entry.isIntersecting && loadNext(), {
      rootMargin: "600px 0px",
    });
    observer.observe(node);
    return () => observer.disconnect();
  });

  useEffect(() => () => controller.current?.abort(), []);

  const items = products.map((product) => (
    <li key={product.id}>{view === "list" ? <ProductRow product={product} /> : <ProductCard product={product} />}</li>
  ));

  return (
    <>
      {view === "list" ? (
        <ul className="space-y-4">{items}</ul>
      ) : (
        <ul className="product-grid-filtered grid grid-cols-1 gap-4 sm:grid-cols-3 sm:gap-5 lg:grid-cols-3 lg:gap-6">
          {items}
        </ul>
      )}

      {hasMore ? (
        <div ref={sentinel} role="status" className="flex justify-center py-8">
          {failed ? (
            <button
              type="button"
              onClick={loadNext}
              className="text-small font-medium text-text-brand transition-opacity duration-150 hover:opacity-80"
            >
              Could not load more products. Try again
            </button>
          ) : (
            <>
              <span className="size-6 animate-spin rounded-full border-2 border-border-default border-t-brand-500" />
              <span className="sr-only">Loading more products</span>
            </>
          )}
        </div>
      ) : null}
    </>
  );
}
