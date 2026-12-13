import Link from "next/link";
import { AppImage } from "@/components/ui/app-image";
import { Badge } from "@/components/ui/badge";
import { CartIcon, EyeIcon, TrashIcon } from "@/components/ui/icons";
import type { WishlistItem } from "@/lib/cart/types";
import { taka } from "@/lib/money";

function savedOn(iso: string) {
  return new Date(iso).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "Asia/Dhaka",
  });
}

const PRIMARY =
  "shine relative inline-flex h-10 min-w-0 flex-1 items-center justify-center gap-2 rounded-md bg-brand-500 px-4 @max-[11rem]:gap-1.5 @max-[11rem]:px-2 text-small font-medium text-on-brand shadow-brand transition-[background-color,transform] duration-200 ease-[var(--ease-hover)] hover:bg-brand-600 active:scale-[0.98]";

/**
 * A saved product. Close to the shop card, but the hover actions are replaced
 * by the two things a wishlist is for: move it to the bag, or drop it. A
 * product saved without an option picked goes to its page to choose one.
 */
export function WishlistCard({
  item,
  onMove,
  onRemove,
}: {
  item: WishlistItem;
  onMove: () => void;
  onRemove: () => void;
}) {
  const onSale = item.compareAtPrice !== null && item.compareAtPrice > item.unitPrice;
  const discountPct =
    onSale && item.compareAtPrice ? Math.round(((item.compareAtPrice - item.unitPrice) / item.compareAtPrice) * 100) : null;

  return (
    <article className="group flex h-full flex-col overflow-hidden rounded-lg border border-border-subtle bg-bg-surface shadow-sm transition-shadow duration-200 hover:shadow-md">
      <div className="relative aspect-4/3 overflow-hidden bg-bg-sunken">
        <Link href={item.href} tabIndex={-1} aria-hidden="true" className="absolute inset-0">
          <AppImage
            src={item.image}
            alt={item.name}
            fill
            sizes="(min-width: 1280px) 25vw, (min-width: 1024px) 33vw, 50vw"
            className="transform-gpu object-cover transition-transform duration-300 ease-[var(--ease-hover)] group-hover:scale-[1.06]"
          />
        </Link>

        <div className="absolute inset-x-3 top-3 flex items-start justify-between gap-2">
          {discountPct !== null ? (
            <Badge tone="accent" variant="solid">
              {discountPct}% OFF
            </Badge>
          ) : (
            <span />
          )}

          <button
            type="button"
            onClick={onRemove}
            aria-label={`Remove ${item.name} from wishlist`}
            className="flex size-10 shrink-0 items-center justify-center rounded-full bg-bg-surface/90 sm:size-8 text-text-tertiary shadow-xs backdrop-blur-sm transition-colors duration-150 hover:bg-danger-subtle hover:text-danger-text"
          >
            <TrashIcon className="size-4" />
          </button>
        </div>
      </div>

      <div className="flex min-w-0 flex-1 flex-col gap-2 p-3 sm:p-4">
        <h3 className="line-clamp-2 text-small font-semibold break-words text-text-primary">
          <Link href={item.href} className="hover:text-text-brand">
            {item.name}
          </Link>
        </h3>
        {item.optionLabel ? <p className="text-caption text-text-secondary">{item.optionLabel}</p> : null}

        <div className="flex flex-wrap items-baseline gap-2">
          <p className="text-body font-semibold tabular text-text-primary">
            {item.needsOption ? "From " : ""}{taka(item.unitPrice)}
          </p>
          {onSale && item.compareAtPrice ? (
            <p className="text-caption tabular text-text-tertiary line-through">{taka(item.compareAtPrice)}</p>
          ) : null}
        </div>

        <div className="mt-auto space-y-2 pt-2">
          {/* A container: in a phone's two columns the view link steps aside so
              the main action keeps its label, and at 320px the cart icon too */}
          <div className="@container flex gap-2">
            {item.needsOption ? (
              <Link href={item.href} className={PRIMARY}>
                <span className="relative z-2 truncate">Choose options</span>
              </Link>
            ) : (
              <button type="button" onClick={onMove} disabled={item.maxQuantity < 1} className={`${PRIMARY} disabled:pointer-events-none disabled:opacity-45`}>
                <span className="relative z-2 flex shrink-0 @max-[7.5rem]:hidden [&>svg]:size-4" aria-hidden="true">
                  <CartIcon />
                </span>
                <span className="relative z-2 truncate">{item.maxQuantity < 1 ? "Sold out" : "Move to bag"}</span>
              </button>
            )}

            {/* Matches the shop card's icon-only view action, but this one
                navigates — so it is a Link wearing Button's secondary skin
                rather than a <button>. */}
            <Link
              href={item.href}
              aria-label={`View ${item.name}`}
              className="flex size-10 shrink-0 items-center justify-center rounded-md border border-border-default @max-[10rem]:hidden bg-bg-surface text-text-primary shadow-xs transition-colors duration-200 ease-[var(--ease-hover)] hover:border-border-strong hover:bg-bg-hover"
            >
              <EyeIcon className="size-4" />
            </Link>
          </div>

          <p className="text-center text-micro text-text-tertiary">Saved {savedOn(item.savedAt)}</p>
        </div>
      </div>
    </article>
  );
}
