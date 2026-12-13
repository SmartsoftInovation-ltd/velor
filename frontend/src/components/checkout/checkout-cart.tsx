"use client";

import Link from "next/link";
import { CheckoutCard } from "@/components/checkout/checkout-section";
import { AppImage } from "@/components/ui/app-image";
import { TrashIcon } from "@/components/ui/icons";
import { QuantityStepper } from "@/components/ui/quantity-stepper";
import type { CartLine } from "@/lib/cart/types";
import { taka } from "@/lib/money";


/** The bag, editable in place: quantity and remove change the cart the summary totals. */
export function CheckoutCart({
  lines,
  onQuantity,
  onRemove,
  disabled = false,
}: {
  lines: CartLine[];
  onQuantity: (key: string, quantity: number) => void;
  onRemove: (key: string) => void;
  disabled?: boolean;
}) {
  return (
    <CheckoutCard
      title="Your Cart"
      // First on a phone or tablet (one column), so the shopper sees what
      // they are buying before the form; in its grid cell from lg
      className="h-full max-lg:order-first"
      action={
        <Link href="/cart" className="text-caption font-medium text-text-secondary transition-colors duration-150 hover:text-text-brand">
          Edit cart
        </Link>
      }
    >
      <ul className="divide-y divide-border-subtle">
        {lines.map((line) => (
          <li key={line.key} className="flex flex-wrap items-center gap-3 py-3 first:pt-0 last:pb-0 sm:flex-nowrap">
            <Link href={line.href} className="relative size-14 shrink-0 overflow-hidden rounded-md bg-bg-sunken">
              <AppImage src={line.image} alt={line.name} fill sizes="56px" className="object-cover" />
            </Link>

            <div className="min-w-0 flex-1">
              <p className="truncate text-small font-medium text-text-primary">{line.name}</p>
              <p className="text-caption text-text-tertiary">
                <span className="tabular">{taka(line.unitPrice)}</span>
                {line.optionLabel ? <> · {line.optionLabel}</> : null}
              </p>
            </div>

            <div className="flex items-center gap-3 max-sm:w-full max-sm:justify-between min-[400px]:max-sm:pl-[68px]">
              <QuantityStepper
                compact
                value={line.quantity}
                max={line.maxQuantity}
                disabled={disabled}
                onChange={(next) => onQuantity(line.key, next)}
              />
              <p className="w-20 text-right text-small font-semibold tabular text-text-primary">
                {taka(line.unitPrice * line.quantity)}
              </p>
              <button
                type="button"
                onClick={() => onRemove(line.key)}
                disabled={disabled}
                aria-label={`Remove ${line.name}`}
                className="flex size-8 shrink-0 items-center justify-center rounded-md bg-danger-subtle pointer-coarse:size-10 text-danger-text transition-colors duration-150 hover:bg-danger-solid hover:text-white disabled:opacity-45"
              >
                <TrashIcon className="size-4" />
              </button>
            </div>
          </li>
        ))}
      </ul>
    </CheckoutCard>
  );
}
