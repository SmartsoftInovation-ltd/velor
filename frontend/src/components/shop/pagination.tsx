import Link from "next/link";
import { ChevronLeftIcon, ChevronRightIcon } from "@/components/ui/icons";
import { buildShopHref } from "@/lib/catalog/query-params";
import type { ShopQuery } from "@/lib/catalog/types";
import { cn } from "@/lib/cn";

const STEP =
  "flex h-10 min-w-10 items-center justify-center rounded-md border px-2 text-small font-medium transition-colors duration-150";

export function Pagination({
  query,
  page,
  pageCount,
}: {
  query: ShopQuery;
  page: number;
  pageCount: number;
}) {
  if (pageCount <= 1) return null;

  const pages = pageWindow(page, pageCount);

  return (
    <nav aria-label="Pagination" className="flex flex-wrap items-center justify-center gap-1.5 sm:gap-2">
      <Link
        href={buildShopHref(query, { page: page - 1 })}
        aria-label="Previous page"
        aria-disabled={page === 1}
        className={cn(
          STEP,
          page === 1
            ? "pointer-events-none border-border-subtle text-text-disabled"
            : "border-border-default text-text-secondary hover:border-border-strong hover:bg-bg-hover hover:text-text-primary",
        )}
      >
        <ChevronLeftIcon className="size-4" />
      </Link>

      {pages.map((item, index) =>
        item === null ? (
          <span
            key={`gap-${index}`}
            aria-hidden="true"
            className="flex h-10 min-w-6 items-center justify-center text-small text-text-tertiary"
          >
            …
          </span>
        ) : (
          <Link
            key={item}
            href={buildShopHref(query, { page: item })}
            aria-current={item === page ? "page" : undefined}
            className={cn(
              STEP,
              item === page
                ? "border-brand-500 bg-brand-500 text-on-brand"
                : "border-border-default text-text-secondary hover:border-border-strong hover:bg-bg-hover hover:text-text-primary",
            )}
          >
            {item}
          </Link>
        ),
      )}

      <Link
        href={buildShopHref(query, { page: page + 1 })}
        aria-label="Next page"
        aria-disabled={page === pageCount}
        className={cn(
          STEP,
          page === pageCount
            ? "pointer-events-none border-border-subtle text-text-disabled"
            : "border-border-default text-text-secondary hover:border-border-strong hover:bg-bg-hover hover:text-text-primary",
        )}
      >
        <ChevronRightIcon className="size-4" />
      </Link>
    </nav>
  );
}

/**
 * The first and last page, the current one and its neighbours; `null` marks a
 * gap. A run of one hidden page shows the page itself, since an ellipsis would
 * take the same room.
 */
function pageWindow(page: number, pageCount: number): (number | null)[] {
  const shown = new Set([1, pageCount, page - 1, page, page + 1]);
  const items: (number | null)[] = [];
  for (let item = 1; item <= pageCount; item += 1) {
    const gapOfOne = !shown.has(item) && shown.has(item - 1) && shown.has(item + 1);
    if (shown.has(item) || gapOfOne) items.push(item);
    else if (items[items.length - 1] !== null) items.push(null);
  }
  return items;
}
