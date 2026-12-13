"use server";

import { headers } from "next/headers";
import { ApiError, apiFetch, storeHostFrom } from "@/lib/store-api";

export type SubscribeState = {
  /** "subscribed" or "already" once the API has the address */
  result?: "subscribed" | "already";
  error?: string;
  /** What was typed, so a refused form keeps it */
  email?: string;
};

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** The footer Subscribe box: adds the address to this store's mailing list */
export async function subscribeAction(_prev: SubscribeState, form: FormData): Promise<SubscribeState> {
  const email = String(form.get("email") ?? "").trim();
  if (!email) return { error: "Please enter your email.", email };
  if (email.length > 254 || !EMAIL.test(email)) return { error: "Please enter a valid email address.", email };

  try {
    const data = await apiFetch<{ alreadySubscribed: boolean }>(storeHostFrom(await headers()), "/shop/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email }),
    });
    return { result: data?.alreadySubscribed ? "already" : "subscribed" };
  } catch (error) {
    // The API words its refusals (bad email, too many tries); a crash is generic
    const message =
      error instanceof ApiError && error.status < 500
        ? error.message
        : "We could not subscribe you just now. Please try again.";
    return { error: message, email };
  }
}
