"use client";

import { useCallback, useEffect, useRef, type RefObject } from "react";
import { saveIncompleteAction } from "@/lib/actions/checkout";
import type { CartLine } from "@/lib/cart/types";
import { draftFromForm } from "@/lib/checkout-draft";

const QUIET_MS = 1500;

/**
 * Keeps the checkout as typed on the shop's side, as an incomplete order staff
 * can follow up if the shopper leaves without ordering. Sent a moment after
 * they stop typing, once there is a full phone number (the action checks),
 * and again whenever the bag or the delivery option changes. Returns the
 * function the form calls on every change.
 */
export function useIncompleteOrder({
  formRef,
  lines,
  deliveryId,
  placed,
  ready,
  guestId,
}: {
  formRef: RefObject<HTMLFormElement | null>;
  lines: CartLine[];
  deliveryId: string;
  placed: boolean;
  ready: boolean;
  guestId: string;
}) {
  const latest = useRef({ lines, deliveryId, placed, guestId });
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSent = useRef("");

  useEffect(() => {
    latest.current = { lines, deliveryId, placed, guestId };
  });

  // Sends what is typed now, unless it is what was last sent
  const send = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const { lines: now, deliveryId: chosen, placed: done, guestId: guest } = latest.current;
    if (done || !formRef.current || !now.length) return;
    const typed = draftFromForm(new FormData(formRef.current));
    const items = now.map(({ productId, variantId, quantity }) => ({ productId, variantId, quantity }));
    const details = {
      fullName: typed.fullName,
      phone: typed.phone,
      email: typed.email,
      city: typed.city,
      address: typed.address,
      deliveryChargeId: chosen,
    };
    const key = JSON.stringify([items, details]);
    if (key === lastSent.current) return;
    lastSent.current = key;
    void saveIncompleteAction(items, guest, details);
  }, [formRef]);

  const schedule = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(send, QUIET_MS);
  }, [send]);

  // Leaving the tab or closing it sends a change still waiting on the timer at
  // once, so the shop's copy holds the last thing typed. The shop lists it as
  // an incomplete order a minute later.
  useEffect(() => {
    const flush = () => {
      if (document.visibilityState === "hidden" && timer.current) send();
    };
    document.addEventListener("visibilitychange", flush);
    window.addEventListener("pagehide", flush);
    return () => {
      document.removeEventListener("visibilitychange", flush);
      window.removeEventListener("pagehide", flush);
    };
  }, [send]);

  const bagKey = lines.map((line) => `${line.key}:${line.quantity}`).join(",");
  useEffect(() => {
    if (ready) schedule();
  }, [ready, bagKey, deliveryId, schedule]);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  return schedule;
}
