import Link from "next/link";
import { AppImage } from "@/components/ui/app-image";
import { StatusDot } from "@/components/ui/badge";
import { HeartIcon, TrashIcon } from "@/components/ui/icons";
import type { CartLine } from "@/lib/cart/types";
import { taka } from "@/lib/money";

const STEP =
  "flex size-10 items-center justify-center text-text-secondary transition-colors duration-150 hover:bg-bg-hover hover:text-text-primary disabled:text-text-disabled disabled:hover:bg-transparent";

/**
 * One cart line: what it is, its price, and the controls to change it. The
 * row owns no state; the cart view passes the handlers in.
 */
export function CartLineRow({
  line,
  onQuantity,
  onRemove,
  onSave,
}: {
  line: CartLine;
  onQuantity: (quantity: number) => void;
  onRemove: () => void;
  onSave: () => void;
}) {
  const lineTotal = line.unitPrice * line.quantity;
  const onSale = line.compareAtPrice !== null && line.compareAtPrice > line.unitPrice;
  const low = line.maxQuantity <= 5;

  // Below 375px the controls row drops under the image and spans the card,
  // so the stepper and both actions keep one line.
  return (
    <li className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-3 rounded-xl border border-border-subtle bg-bg-surface p-3 shadow-xs sm:gap-x-5 sm:gap-y-4 sm:p-5">
      <Link href={line.href} className="relative size-20 shrink-0 overflow-hidden rounded-lg bg-bg-sunken min-[375px]:row-span-2 min-[375px]:size-24 sm:size-32">
        <AppImage src={line.image} alt={line.name} fill sizes="128px" className={line.unavailable ? "object-cover opacity-50" : "object-cover"} />
      </Link>

      <div className="flex min-w-0 items-start justify-between gap-3 sm:gap-4">
        <div className="min-w-0 space-y-1.5">
          <h2 className="line-clamp-2 text-body font-semibold break-words text-text-primary">
            <Link href={line.href} className="hover:text-text-brand">
              {line.name}
            </Link>
          </h2>
          {line.optionLabel ? <p className="text-caption text-text-secondary">{line.optionLabel}</p> : null}

          {line.unavailable ? (
            <StatusDot tone="danger" size="sm">
              No longer available
            </StatusDot>
          ) : (
            <StatusDot tone={low ? "warning" : "success"} size="sm">
              {low ? `Only ${line.maxQuantity} left` : "In stock"}
            </StatusDot>
          )}
        </div>

        <div className="shrink-0 text-right">
          <p className="text-body font-semibold tabular text-text-primary">{taka(lineTotal)}</p>
          {onSale && line.compareAtPrice ? (
            <p className="text-caption tabular text-text-tertiary line-through">
              {taka((line.compareAtPrice * line.quantity))}
            </p>
          ) : null}
        </div>
      </div>

      <div className="col-span-2 flex flex-wrap items-center justify-between gap-2 min-[375px]:col-span-1 min-[375px]:col-start-2 min-[375px]:self-end">
        <div className="flex h-10 items-center rounded-md border border-border-default bg-bg-surface">
          <button
            type="button"
            onClick={() => onQuantity(line.quantity - 1)}
            disabled={line.unavailable || line.quantity <= 1}
            aria-label={`Decrease quantity of ${line.name}`}
            className={`${STEP} rounded-l-md`}
          >
            −
          </button>
          <span className="w-8 text-center text-small font-medium tabular" aria-live="polite">
            {line.quantity}
          </span>
          <button
            type="button"
            onClick={() => onQuantity(line.quantity + 1)}
            disabled={line.unavailable || line.quantity >= line.maxQuantity}
            aria-label={`Increase quantity of ${line.name}`}
            className={`${STEP} rounded-r-md`}
          >
            +
          </button>
        </div>

        {/* Icon-only on a phone; the labels stay for screen readers */}
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onSave}
            className="flex h-10 min-w-10 items-center justify-center gap-1.5 rounded-md px-2 text-caption font-medium text-text-tertiary transition-colors duration-150 hover:bg-bg-hover hover:text-text-primary"
          >
            <HeartIcon className="size-4" />
            <span className="max-sm:sr-only">Save for later</span>
          </button>
          <button
            type="button"
            onClick={onRemove}
            className="flex h-10 min-w-10 items-center justify-center gap-1.5 rounded-md bg-danger-subtle px-2 text-caption font-medium text-danger-text transition-[filter] duration-150 hover:brightness-95"
          >
            <TrashIcon className="size-4" />
            <span className="max-sm:sr-only">Remove</span>
          </button>
        </div>
      </div>
    </li>
  );
}
