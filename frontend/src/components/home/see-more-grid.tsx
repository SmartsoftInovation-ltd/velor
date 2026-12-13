"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { ArrowRightIcon } from "@/components/ui/icons";
import { buttonClassName } from "@/components/ui/button";
import type { CatalogProduct } from "@/lib/catalog/types";
import { ProductCard } from "./product-card";

const INITIAL = 8;
const ROWS_PER_STEP = 2;

/**
 * A home section's products: the first two rows, then two more rows per "See
 * more". Once every product is on screen the button leads to the shop instead.
 *
 * The server sends product data, not rendered cards, so the hidden ones cost a
 * few hundred bytes each and no images until they are shown.
 */
export function SeeMoreGrid({ products, moreHref = "/shop" }: { products: CatalogProduct[]; moreHref?: string }) {
  const [shown, setShown] = useState(INITIAL);
  const list = useRef<HTMLUListElement>(null);
  const more = shown < products.length;

  // Columns differ per breakpoint and per the store's grid setting, so ask the
  // grid itself how many it has rather than repeating the breakpoints here.
  const showMore = () => {
    const node = list.current;
    const columns = node ? getComputedStyle(node).gridTemplateColumns.split(" ").length : 4;
    setShown((count) => count + columns * ROWS_PER_STEP);
  };

  const buttonClass = buttonClassName("secondary", "md");

  return (
    <>
      <ul ref={list} className="product-grid grid grid-cols-1 gap-4 sm:grid-cols-3 sm:gap-5 lg:grid-cols-4 lg:gap-6">
        {products.slice(0, shown).map((product) => (
          // Two offers can be variants of one product: only the link tells them apart
          <li key={`${product.id}:${product.href}`}>
            <ProductCard product={product} />
          </li>
        ))}
      </ul>

      <div className="mt-8 flex justify-center sm:mt-10">
        {more ? (
          <button type="button" onClick={showMore} className={buttonClass}>
            See more
          </button>
        ) : (
          <Link href={moreHref} className={`group ${buttonClass}`}>
            See more
            <ArrowRightIcon className="size-4 transition-transform duration-200 ease-out group-hover:translate-x-0.5" />
          </Link>
        )}
      </div>
    </>
  );
}
