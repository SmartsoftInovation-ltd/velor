import Link from "next/link";
import { AppImage } from "@/components/ui/app-image";
import { Badge, StatusDot } from "@/components/ui/badge";
import { WishlistToggle } from "@/components/cart/wishlist-toggle";
import { QuickViewButton } from "@/components/product/quick-view-button";
import { buttonClassName } from "@/components/ui/button";
import { Stars } from "@/components/ui/stars";
import type { CatalogProduct } from "@/lib/catalog/types";
import { taka } from "@/lib/money";

export function ProductCard({ product }: { product: CatalogProduct }) {
  const { compareAtPrice, price, stock } = product;
  const onSale = compareAtPrice !== undefined && compareAtPrice > price;
  const discountPct =
    onSale && compareAtPrice !== undefined
      ? Math.round(((compareAtPrice - price) / compareAtPrice) * 100)
      : null;

  // No stars until the product has been rated
  const rating =
    product.rating > 0 ? (
      <div className="flex items-center gap-2">
        <Stars rating={product.rating} />
        <span className="text-caption text-text-tertiary tabular card-overlay:text-white/70">
          {product.rating}
          {product.reviews ? ` (${product.reviews})` : null}
        </span>
      </div>
    ) : null;
  // The buy layout: bigger stars and the rating count spelled out
  const buyRating =
    product.rating > 0 ? (
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 @max-[10rem]/card:gap-x-1.5">
        <Stars rating={product.rating} className="size-4 @max-[10rem]/card:size-3" />
        <span className="text-micro font-medium whitespace-nowrap text-text-secondary tabular">
          {product.reviews
            ? `${product.reviews} Ratings`
            : product.rating}
        </span>
      </div>
    ) : null;
  const stockLine = (
    <>
      {stock === "in" ? <StatusDot tone="success">In stock</StatusDot> : null}
      {stock === "low" ? (
        <StatusDot tone="warning">
          {product.stockCount ? `Only ${product.stockCount} left` : "Low stock"}
        </StatusDot>
      ) : null}
      {stock === "out" ? <StatusDot tone="danger">Out of stock</StatusDot> : null}
    </>
  );

  return (
    <article className="group @container/card relative flex h-full flex-col overflow-hidden rounded-lg border border-border-subtle bg-bg-surface shadow-sm card-buy:rounded-xl card-buy:border-border-default card-buy:p-4 card-buy:shadow-none max-sm:card-buy:p-3 max-[22.5rem]:card-buy:p-2.5 card-minimal:rounded-none card-minimal:border-transparent card-minimal:bg-transparent card-minimal:shadow-none">
      <div className="relative aspect-4/3 overflow-hidden bg-bg-sunken card-minimal:aspect-square card-minimal:rounded-lg card-buy:aspect-5/4 card-buy:rounded-lg card-overlay:aspect-3/4 card-overlay:@max-[12rem]/card:aspect-2/3 card-overlay:@max-[10rem]/card:aspect-3/5">
        {/* The link fills the well itself: a bare <Link> is `static`, so the
            `fill` image below would size against the card instead of it. */}
        <Link
          href={product.href}
          tabIndex={-1}
          aria-hidden="true"
          className="absolute inset-0"
        >
          <AppImage
            src={product.image}
            alt={product.alt}
            fill
            sizes="(min-width: 1280px) 320px, (min-width: 1024px) 25vw, 50vw"
            className="transform-gpu object-cover transition-transform duration-300 ease-[var(--ease-hover)] group-hover:scale-[1.06]"
          />
        </Link>

        <div className="absolute inset-x-3 top-3 flex items-start justify-between">
          {discountPct !== null ? (
            <Badge tone="accent" variant="solid">
              {discountPct}% OFF
            </Badge>
          ) : (
            <span />
          )}
          <WishlistToggle item={product.item} size="sm" className="shrink-0 rounded-full" />
        </div>

        {stock === "out" ? (
          <div className="absolute inset-0 flex items-center justify-center bg-bg-canvas/70 backdrop-blur-[1px]">
            <span className="rounded-md bg-bg-inverse px-3 py-1.5 text-caption font-medium text-text-inverse">
              Sold out
            </span>
          </div>
        ) : null}
      </div>

      <div className="flex min-w-0 flex-1 flex-col gap-3 p-3 sm:gap-4 sm:p-5 card-buy:gap-3 card-buy:px-0 card-buy:pb-0 card-buy:pt-4 max-sm:card-buy:pt-3 card-minimal:gap-3 card-minimal:px-0 card-minimal:pb-0 card-minimal:pt-3 card-overlay:absolute card-overlay:inset-x-0 card-overlay:bottom-0 card-overlay:gap-3 card-overlay:bg-linear-to-t card-overlay:from-black/85 card-overlay:via-black/60 card-overlay:to-transparent card-overlay:p-4 card-overlay:pt-14 card-overlay:@max-[10rem]/card:gap-2 card-overlay:@max-[10rem]/card:p-3 card-overlay:@max-[10rem]/card:pt-10">
        <div className="space-y-1.5">
          <p className="truncate text-micro font-medium tracking-wide text-text-tertiary uppercase card-minimal:hidden card-buy:hidden card-overlay:text-white/70 card-overlay:@max-[10rem]/card:hidden">
            {product.brand}
          </p>
          <h3 className="text-h3 font-semibold text-text-primary card-overlay:text-white @max-[10rem]/card:text-body @max-[10rem]/card:leading-snug">
            <Link href={product.href} title={product.name} className="block truncate @max-[10rem]/card:line-clamp-2 @max-[10rem]/card:whitespace-normal">
              {product.name}
            </Link>
          </h3>
          {rating ? <div className="card-buy:hidden">{rating}</div> : null}
        </div>

        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span className={`text-h3 font-semibold tabular card-overlay:text-white card-buy:font-medium ${onSale ? "text-text-accent" : "text-text-primary"}`}>
            {taka(price)}
          </span>
          {onSale && compareAtPrice !== undefined ? (
            <span className="text-small text-text-tertiary line-through tabular card-overlay:text-white/70 card-buy:text-h3 card-buy:@max-[10rem]/card:text-small">
              {taka(compareAtPrice)}
            </span>
          ) : null}
        </div>

        {/* Rating and stock share a row only on a wide card. A narrow one (two
            columns on a phone) stacks them, both flush left, rather than
            letting the stock line wrap to a ragged right-aligned second row. */}
        <div className="hidden flex-col items-start gap-1.5 card-buy:flex @min-[13rem]/card:flex-row @min-[13rem]/card:items-center @min-[13rem]/card:justify-between @min-[13rem]/card:gap-3">
          {buyRating}
          {stockLine}
        </div>

        <div className="mt-auto space-y-3 card-buy:pt-1">
          <div className="card-minimal:hidden card-overlay:hidden card-buy:hidden">{stockLine}</div>

          {/* A container, so a narrow card (two columns on a phone) can drop the
              button's label and keep the cart icon instead of clipping it */}
          <div className="@container flex gap-2 @max-[8rem]:gap-1.5">
            <QuickViewButton
              product={product}
              className="min-w-0 @max-[10rem]:gap-1.5 @max-[10rem]:px-2 @max-[7.5rem]:px-0 @max-[7.5rem]:[&>span:not(:has(svg))]:hidden card-buy:w-auto! card-buy:min-w-0 card-buy:flex-1 card-buy:gap-1.5 card-buy:rounded-full card-buy:bg-bg-inverse! card-buy:px-2.5 card-buy:h-11 card-buy:text-body card-buy:font-semibold card-buy:text-text-inverse! card-buy:shadow-md! card-buy:hover:opacity-90 card-buy:@max-[13rem]:flex-none card-buy:@max-[13rem]:w-10! card-buy:@max-[13rem]:px-0 card-buy:@max-[13rem]:[&>span:not(:has(svg))]:hidden"
            />
            {/* Opens the product page, where the shopper picks options and quantity */}
            <Link
              href={product.href}
              className={`${buttonClassName("primary", "md")} hidden! card-buy:inline-flex! card-buy:min-w-0 card-buy:flex-1 card-buy:rounded-full card-buy:bg-[var(--buy-now)]! card-buy:px-2.5 card-buy:h-11 card-buy:text-body card-buy:font-semibold card-buy:text-[var(--on-buy-now)]! card-buy:shadow-md! card-buy:hover:opacity-90 card-buy:@max-[9.5rem]:px-1 card-buy:@max-[9.5rem]:text-small`}
            >
              {/* "Now" steps out of sight on the narrowest cards; screen readers keep it */}
              <span className="relative z-2">
                Buy<span className="@max-[6.5rem]:sr-only"> Now</span>
              </span>
            </Link>
          </div>
        </div>
      </div>
    </article>
  );
}
