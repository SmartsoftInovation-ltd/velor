import Link from "next/link";
import { AppImage } from "@/components/ui/app-image";
import { Badge, StatusDot } from "@/components/ui/badge";
import { WishlistToggle } from "@/components/cart/wishlist-toggle";
import { QuickViewButton } from "@/components/product/quick-view-button";
import { buttonClassName } from "@/components/ui/button";
import { Stars } from "@/components/ui/stars";
import type { CatalogProduct } from "@/lib/catalog/types";
import { taka } from "@/lib/money";

/**
 * The list-view counterpart to ProductCard: same data, laid out on one row so
 * more of the result set fits on screen. A separate component rather than a
 * variant prop — the two share no markup beyond the pieces they both import.
 */
export function ProductRow({ product }: { product: CatalogProduct }) {
  const { compareAtPrice, price, stock } = product;
  const onSale = compareAtPrice !== undefined && compareAtPrice > price;
  const discountPct =
    onSale && compareAtPrice !== undefined
      ? Math.round(((compareAtPrice - price) / compareAtPrice) * 100)
      : null;

  return (
    // A grid so the actions row can span the card on a phone (beside the image
    // there is no room for both buttons) and sit under the text from sm up
    <article className="group grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-3 overflow-hidden rounded-lg border border-border-subtle bg-bg-surface p-3 shadow-sm sm:grid-rows-[1fr_auto] sm:gap-x-5 sm:p-4">
      <div className="relative aspect-square w-32 shrink-0 self-start overflow-hidden min-[400px]:w-36 sm:row-span-2 rounded-md bg-bg-sunken sm:w-48">
        <Link href={product.href} tabIndex={-1} aria-hidden="true" className="absolute inset-0">
          <AppImage
            src={product.image}
            alt={product.alt}
            fill
            sizes="(min-width: 640px) 12rem, 9rem"
            className="transform-gpu object-cover transition-transform duration-300 ease-[var(--ease-hover)] group-hover:scale-[1.06]"
          />
        </Link>
        {discountPct !== null ? (
          <div className="absolute top-2 left-2">
            <Badge tone="accent" variant="solid">
              {discountPct}% OFF
            </Badge>
          </div>
        ) : null}
        {/* On the image, as on the grid card: the bottom corner, clear of the badge */}
        <div className="absolute right-2 bottom-2">
          <WishlistToggle item={product.item} size="sm" className="rounded-full" />
        </div>
      </div>

      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <p className="truncate text-micro font-medium tracking-wide text-text-tertiary uppercase">
          {product.brand}
        </p>
        <h3 className="text-body font-semibold text-text-primary sm:text-h3">
          {/* Two lines on a phone, where the column is narrow; one line above */}
          <Link href={product.href} title={product.name} className="line-clamp-2 sm:block sm:truncate">
            {product.name}
          </Link>
        </h3>

        <div className="flex items-center gap-2">
          <Stars rating={product.rating} />
          <span className="text-caption text-text-tertiary tabular">
            {product.rating} ({product.reviews})
          </span>
        </div>

        <div className="flex flex-wrap items-baseline gap-x-2">
          <span className="text-h3 font-semibold text-text-primary tabular">
            {taka(price)}
          </span>
          {onSale && compareAtPrice !== undefined ? (
            <span className="text-small text-text-tertiary line-through tabular">
              {taka(compareAtPrice)}
            </span>
          ) : null}
        </div>
      </div>

      <div className="col-span-2 flex flex-wrap items-center gap-x-3 gap-y-2 sm:col-span-1 sm:col-start-2">
        {stock === "in" ? <StatusDot tone="success">In stock</StatusDot> : null}
        {stock === "low" ? (
          <StatusDot tone="warning">
            {product.stockCount ? `Only ${product.stockCount} left` : "Low stock"}
          </StatusDot>
        ) : null}
        {stock === "out" ? <StatusDot tone="danger">Out of stock</StatusDot> : null}

        {/* The grid card's two buttons: Add to cart opens the quick view to pick
            the option and quantity; Buy now opens the product page. Side by
            side across the card on a phone, at the row's end from sm up. */}
        <div className="grid w-full grid-cols-2 gap-2 sm:ml-auto sm:flex sm:w-auto">
          <QuickViewButton product={product} className="min-w-0 sm:w-auto" />
          <Link href={product.href} className={`${buttonClassName("primary", "md")} min-w-0`}>
            <span className="relative z-2">Buy now</span>
          </Link>
        </div>
      </div>
    </article>
  );
}
