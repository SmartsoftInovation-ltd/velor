"use client";

import { useRouter } from "next/navigation";
import { AddToCartButton } from "@/components/cart/add-to-cart-button";
import { useCart } from "@/components/cart/use-cart";
import { Button } from "@/components/ui/button";
import { QuantityStepper } from "@/components/ui/quantity-stepper";
import { PhoneIcon, WhatsAppIcon } from "@/components/ui/icons-footer";
import type { ItemSnapshot } from "@/lib/cart/types";

const WHATSAPP_NUMBER = "8801234567890";
const PHONE_NUMBER = "+880123456789";

/**
 * Quantity plus the four ways to order. Add to cart saves the picked option
 * in this shop's cart (see `.claude/specs/cart-wishlist.md`); Buy now does
 * the same and goes straight to the cart. The two contact buttons are real
 * links: they hand off to WhatsApp and the dialler, which need no backend.
 */
export function BuyActions({
  qty,
  setQty,
  max,
  soldOut,
  productName,
  item,
}: {
  qty: number;
  setQty: (next: number) => void;
  max: number;
  soldOut: boolean;
  productName: string;
  item: ItemSnapshot;
}) {
  const router = useRouter();
  const { add } = useCart();
  const buyNow = () => {
    const result = add(item, qty);
    if (result !== "full" && result !== "unavailable") router.push("/cart");
  };
  const message = encodeURIComponent(
    `Hi, I'd like to order: ${productName} (qty ${qty})`,
  );

  return (
    // One grid so a phone can pair the stepper with Add to cart on the first
    // row, give Buy now its own, and set the two contact links side by side.
    // From sm: quantity on its own row, then the four buttons two by two.
    <div className="grid grid-cols-2 gap-3">
      <div className="flex items-center gap-3 sm:col-span-2">
        <span className="hidden text-small font-medium text-text-secondary sm:inline">Quantity</span>
        <QuantityStepper value={qty} max={max} onChange={setQty} />
      </div>

      <AddToCartButton item={item} quantity={qty} variant="secondary" size="lg" fullWidth className="max-sm:h-11 max-sm:px-3" />
      <Button variant="accent" size="lg" disabled={soldOut || item.needsOption} fullWidth onClick={buyNow} className="col-span-2 sm:col-span-1">
        Buy now
      </Button>

      <a
        href={`https://wa.me/${WHATSAPP_NUMBER}?text=${message}`}
        target="_blank"
        rel="noopener noreferrer"
        aria-label="Order on WhatsApp"
        className="flex h-11 items-center justify-center gap-2 rounded-md bg-success-solid px-3 text-body font-medium text-white shadow-xs transition-[filter] duration-200 ease-[var(--ease-hover)] hover:brightness-95 sm:h-12 sm:px-5"
      >
        <WhatsAppIcon className="size-5 shrink-0" />
        {/* The short label fits half a phone's width */}
        <span className="sm:hidden">WhatsApp</span>
        <span className="hidden sm:inline">Order on WhatsApp</span>
      </a>

      <a
        href={`tel:${PHONE_NUMBER}`}
        aria-label="Call for order"
        className="flex h-11 items-center justify-center gap-2 rounded-md bg-info-solid px-3 text-body font-medium text-white shadow-xs transition-[filter] duration-200 ease-[var(--ease-hover)] hover:brightness-95 sm:h-12 sm:px-5"
      >
        <PhoneIcon className="size-5 shrink-0" />
        <span className="sm:hidden">Call</span>
        <span className="hidden sm:inline">Call for order</span>
      </a>
    </div>
  );
}
