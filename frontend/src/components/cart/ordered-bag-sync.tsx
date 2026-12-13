"use client";

import { useCallback, useEffect, useRef } from "react";
import { useToast } from "@/components/ui/toast";
import { orderedBagAction } from "@/lib/actions/cart";
import { dropOrderedLines } from "@/lib/cart/cart-store";
import { guestIdFor } from "@/lib/cart/persisted-list";
import { useCart } from "./use-cart";
import { useShopStorage } from "./shop-storage-provider";

// How often an open, visible tab asks again, and the least gap between asks
const POLL_MS = 30_000;
const MIN_GAP_MS = 10_000;

/**
 * Staff can turn a shopper's unfinished checkout into an order from the
 * dashboard. The API then empties its copy of the bag, but the bag itself
 * lives in this browser, so while the bag has anything in it this asks the
 * API whether that happened and drops every line added before it: on load,
 * when the tab comes back into view, and every 30 seconds while it is in view,
 * so a shopper still on the checkout page sees it empty too. Lines added
 * afterwards stay. Without it the shopper would come back to the items already
 * ordered for them, and could order them twice. Renders nothing.
 */
export function OrderedBagSync() {
  const { tenantId, cart, checkoutDraft } = useShopStorage();
  const { ready, lines } = useCart();
  const toast = useToast();
  const lastAsked = useRef(0);
  const inFlight = useRef(false);

  const ask = useCallback(() => {
    if (!tenantId || !cart.get().length || inFlight.current) return;
    if (Date.now() - lastAsked.current < MIN_GAP_MS) return;
    lastAsked.current = Date.now();
    inFlight.current = true;

    void orderedBagAction(guestIdFor(tenantId))
      .then((ordered) => {
        if (!ordered) return;
        const now = cart.get();
        const kept = dropOrderedLines(now, ordered.convertedAt);
        if (kept.length === now.length) return;
        cart.set(kept);
        if (!kept.length) checkoutDraft.set([]);
        toast({
          tone: "success",
          title: "Your order was placed",
          description: ordered.invoiceId
            ? `Our team placed order ${ordered.invoiceId} for you, so those items left your cart.`
            : "Our team placed your order for you, so those items left your cart.",
        });
      })
      .finally(() => {
        inFlight.current = false;
      });
  }, [tenantId, cart, checkoutDraft, toast]);

  const hasLines = lines.length > 0;
  useEffect(() => {
    if (!ready || !hasLines) return;
    ask();
    const onVisible = () => {
      if (document.visibilityState === "visible") ask();
    };
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") ask();
    }, POLL_MS);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, [ready, hasLines, ask]);

  return null;
}
