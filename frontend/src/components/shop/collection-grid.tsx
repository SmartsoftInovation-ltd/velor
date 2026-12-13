"use client";

import { useEffect, useRef, useState } from "react";
import { ProductCard } from "@/components/home/product-card";
import { buttonClassName } from "@/components/ui/button";
import type { CatalogProduct } from "@/lib/catalog/types";

const BATCH = 12;

/**
 * A collection's products (New arrivals, Offers, Limited offers): the first
 * batch, then the next one as the shopper nears the end of the list. The
 * "View more" button loads a batch straight away, and is the way on for
 * anyone not scrolling — a keyboard user tabbing down the page, say.
 *
 * The server sends product data, not rendered cards, so the products not yet
 * shown cost a few hundred bytes each and no images.
 */
export function CollectionGrid({ products }: { products: CatalogProduct[] }) {
  const [shown, setShown] = useState(BATCH);
  const sentinel = useRef<HTMLDivElement>(null);
  const more = shown < products.length;
  const showMore = () => setShown((count) => count + BATCH);

  // Re-observed after every batch: a sentinel still in view would not fire again
  useEffect(() => {
    const node = sentinel.current;
    if (!node) return;
    const observer = new IntersectionObserver(([entry]) => entry.isIntersecting && showMore(), {
      rootMargin: "600px 0px",
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [shown, more]);

  return (
    <>
      <ul className="product-grid grid grid-cols-1 gap-4 sm:grid-cols-3 sm:gap-5 lg:grid-cols-4 lg:gap-6">
        {products.slice(0, shown).map((product) => (
          // Two offers can be variants of one product: only the link tells them apart
          <li key={`${product.id}:${product.href}`}>
            <ProductCard product={product} />
          </li>
        ))}
      </ul>

      {more ? (
        <div ref={sentinel} className="mt-8 flex justify-center sm:mt-10">
          <button type="button" onClick={showMore} className={buttonClassName("secondary", "md", true)}>
            View more
          </button>
        </div>
      ) : null}
    </>
  );
}
