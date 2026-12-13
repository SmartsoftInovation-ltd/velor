"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition, type FormEvent } from "react";
import { BillingForm } from "@/components/checkout/billing-form";
import { CheckoutCart } from "@/components/checkout/checkout-cart";
import { CheckoutCard, CheckoutPanel } from "@/components/checkout/checkout-section";
import { CouponField, type AppliedCoupon } from "@/components/checkout/coupon-field";
import { DeliveryOptions } from "@/components/checkout/delivery-options";
import { OrderReview } from "@/components/checkout/order-review";
import { PaymentMethods } from "@/components/checkout/payment-methods";
import { useCart, useHydrated } from "@/components/cart/use-cart";
import { useShopStorage } from "@/components/cart/shop-storage-provider";
import { placeOrderAction, previewCouponAction, type PlaceOrderResult } from "@/lib/actions/checkout";
import { useIncompleteOrder } from "@/components/checkout/use-incomplete-order";
import { guestIdFor } from "@/lib/cart/persisted-list";
import type { DeliveryOption, PaymentMethod } from "@/lib/checkout";
import { draftFromForm, readDraft, saveDraft } from "@/lib/checkout-draft";

type Props = { deliveryOptions: DeliveryOption[] };

/**
 * The server cannot read the draft, so the form first renders blank and is
 * mounted afresh with the draft in place as soon as the browser takes over.
 * That swap happens at hydration, before anything can be typed.
 */
export function CheckoutForm(props: Props) {
  const hydrated = useHydrated();
  return <CheckoutFormBody key={hydrated ? "draft" : "server"} {...props} />;
}

/**
 * The whole checkout as one form. Only ids, quantities and the address leave
 * the browser; the shop prices the order. Online payment sends the shopper to
 * SSLCommerz and the bag is kept until the shop confirms the payment, so a
 * failed or cancelled payment can simply be tried again. What is typed is kept
 * as a draft until then too; see lib/checkout-draft.ts.
 */
function CheckoutFormBody({ deliveryOptions }: Props) {
  const router = useRouter();
  const { tenantId, checkoutDraft } = useShopStorage();
  const { lines: all, totals, ready, clear, update, remove } = useCart();
  const lines = all.filter((line) => !line.unavailable);

  const [draft] = useState(() => (ready ? readDraft(checkoutDraft) : null));
  // A delivery option the shop has since removed is not restored
  const [deliveryId, setDeliveryId] = useState(() => {
    if (deliveryOptions.some((option) => option._id === draft?.deliveryChargeId)) return draft?.deliveryChargeId ?? "";
    return deliveryOptions.length === 1 ? deliveryOptions[0]._id : "";
  });
  const [payment, setPayment] = useState<PaymentMethod>(draft?.paymentMethod ?? "cod");
  const [coupon, setCoupon] = useState<AppliedCoupon | null>(null);
  const [result, setResult] = useState<PlaceOrderResult>({});
  const [pending, startTransition] = useTransition();

  const formRef = useRef<HTMLFormElement>(null);
  const keepIncomplete = useIncompleteOrder({
    formRef,
    lines,
    deliveryId,
    placed: Boolean(result.invoiceId),
    ready,
    guestId: guestIdFor(tenantId),
  });

  // An expired draft still holds someone's address: remove it, not just ignore it
  useEffect(() => {
    if (ready && !draft && checkoutDraft.get().length) checkoutDraft.set([]);
  }, [ready, draft, checkoutDraft]);

  if (ready && !lines.length) {
    return (
      <div className="rounded-xl border border-border-subtle bg-bg-surface p-8 text-center shadow-sm">
        <p className="text-body font-semibold text-text-primary">Your bag is empty</p>
        <Link href="/shop" className="mt-2 inline-block text-small font-medium text-text-brand">
          Browse the shop
        </Link>
      </div>
    );
  }

  const refs = () => lines.map(({ productId, variantId, quantity }) => ({ productId, variantId, quantity }));
  const delivery = deliveryOptions.find((option) => option._id === deliveryId);

  const applyCoupon = async (code: string) => {
    const answer = await previewCouponAction(refs(), guestIdFor(tenantId), code, deliveryId);
    if (answer.error || !answer.code) return answer.error ?? "This coupon is not valid.";
    setCoupon({ code: answer.code, discountAmount: answer.discountAmount ?? 0 });
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    // savedAt is only the draft's; the action reads the named fields it needs
    const input = {
      ...draftFromForm(new FormData(event.currentTarget)),
      deliveryChargeId: deliveryId,
      paymentMethod: payment,
      couponCode: coupon?.code ?? "",
    };

    startTransition(async () => {
      const placed = await placeOrderAction(refs(), guestIdFor(tenantId), input, deliveryOptions.length > 0);
      setResult(placed);
      if (!placed.invoiceId) return;
      if (placed.gatewayUrl) {
        window.location.assign(placed.gatewayUrl);
        return;
      }
      clear();
      checkoutDraft.set([]);
      router.push(`/checkout/success?invoice=${encodeURIComponent(placed.invoiceId)}`);
    });
  };

  const errors = result.fieldErrors ?? {};
  const busy = pending || Boolean(result.invoiceId);

  // A coupon was priced for the bag as it was: changing the bag means applying it again
  const changeBag = (change: () => void) => {
    change();
    setCoupon(null);
  };

  return (
    <form
      onSubmit={submit}
      ref={formRef}
      onChange={(event) => {
        saveDraft(checkoutDraft, draftFromForm(new FormData(event.currentTarget)));
        keepIncomplete();
      }}
      noValidate
      className="grid gap-6 lg:grid-cols-2">
      <BillingForm errors={errors} draft={draft} />

      <CheckoutCard title="Payment & Delivery" className="h-full">
        <div className="space-y-4">
          <PaymentMethods selected={payment} onSelect={setPayment} />
          <DeliveryOptions
            options={deliveryOptions}
            selected={deliveryId}
            onSelect={setDeliveryId}
            error={errors.deliveryChargeId}
          />
          <CheckoutPanel title="Coupon Code">
            <CouponField applied={coupon} onApply={applyCoupon} onRemove={() => setCoupon(null)} disabled={busy} />
          </CheckoutPanel>
        </div>
      </CheckoutCard>

      <CheckoutCart
        lines={lines}
        disabled={busy}
        onQuantity={(key, quantity) => changeBag(() => update(key, quantity))}
        onRemove={(key) => changeBag(() => remove(key))}
      />

      <div className="flex flex-col gap-3">
        <OrderReview
          subtotal={totals.subtotal}
          saved={totals.saved}
          deliveryCharge={delivery ? delivery.charge : deliveryOptions.length ? null : 0}
          discount={coupon?.discountAmount ?? 0}
          submitLabel={payment === "sslcommerz" ? "Pay now" : "Place Order"}
          pending={busy}
          error={result.error ?? (Object.keys(errors).length ? "Check the highlighted fields." : undefined)}
        />
        <p className="text-caption text-text-tertiary">
          Your details are saved on this device until you order, and for 7 days at most.
        </p>
      </div>
    </form>
  );
}
