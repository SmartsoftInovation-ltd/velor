import { CheckoutCard } from "@/components/checkout/checkout-section";
import { Button } from "@/components/ui/button";
import { ShieldCheckIcon } from "@/components/ui/icons";

type Props = {
  subtotal: number;
  saved: number;
  /** Null until a delivery option is chosen */
  deliveryCharge: number | null;
  discount: number;
  submitLabel: string;
  pending: boolean;
  error?: string;
};

const taka = (amount: number) => `৳${amount.toLocaleString()}`;

/**
 * The order summary: the running total and the button that places the order. Every figure
 * here is a preview — the shop prices the order again when it is placed, and
 * online payment is opened for the shop's figure, not this one.
 */
export function OrderReview({ subtotal, saved, deliveryCharge, discount, submitLabel, pending, error }: Props) {
  const total = Math.max(0, subtotal - discount) + (deliveryCharge ?? 0);

  return (
    <CheckoutCard title="Order Summary" className="h-full">
      <div className="space-y-5">
        <dl className="space-y-2.5 text-small">
          <div className="flex justify-between">
            <dt className="text-text-secondary">Subtotal</dt>
            <dd className="font-medium tabular text-text-primary">{taka(subtotal)}</dd>
          </div>
          {saved > 0 ? (
            <div className="flex justify-between">
              <dt className="text-text-secondary">You save</dt>
              <dd className="font-medium tabular text-success-text">−{taka(saved)}</dd>
            </div>
          ) : null}
          {discount > 0 ? (
            <div className="flex justify-between">
              <dt className="text-text-secondary">Coupon</dt>
              <dd className="font-medium tabular text-success-text">−{taka(discount)}</dd>
            </div>
          ) : null}
          <div className="flex justify-between">
            <dt className="text-text-secondary">Delivery Charge</dt>
            {deliveryCharge === null ? (
              <dd className="text-text-tertiary">Choose an option</dd>
            ) : (
              <dd className="font-medium tabular text-text-primary">{deliveryCharge ? taka(deliveryCharge) : "Free"}</dd>
            )}
          </div>
        </dl>

        <div className="flex items-baseline justify-between border-t border-border-subtle pt-4">
          <p className="text-body font-semibold text-text-primary">Total</p>
          <p className="text-h2 font-semibold tabular text-text-primary">{taka(total)}</p>
        </div>

        {error ? (
          <p role="alert" className="rounded-md bg-danger-subtle px-3 py-2 text-small text-danger-text">
            {error}
          </p>
        ) : null}

        <Button type="submit" variant="primary" size="lg" fullWidth disabled={pending} className="rounded-full">
          {pending ? "Placing your order…" : submitLabel}
        </Button>

        <p className="flex items-center justify-center gap-1.5 text-center text-caption text-text-tertiary">
          <ShieldCheckIcon className="size-4 shrink-0" />
          Secure checkout · 7-day returns
        </p>
      </div>
    </CheckoutCard>
  );
}
