"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { callAsShopper, shopperIdentity } from "@/lib/actions/shopper-identity";
import { apiFetch, ApiError, storeHostFrom } from "@/lib/store-api";

export type ReviewFormState = {
  posted?: boolean;
  error?: string;
  /** Set when the shopper has to sign in first; the form links there */
  signIn?: string;
  values?: { name: string; title: string; body: string; rating: number };
};

const REVIEW_LIMITS = { name: 60, title: 120, body: 2000 } as const;

/**
 * Posts the Reviews tab form for product `slug` as the signed-in shopper. The
 * review is published at once; the product page is revalidated so it shows
 * in the list and in the rating summary.
 */
export async function submitReviewAction(
  slug: string,
  _prev: ReviewFormState,
  form: FormData,
): Promise<ReviewFormState> {
  const values = {
    name: String(form.get("name") ?? "").trim().slice(0, REVIEW_LIMITS.name),
    title: String(form.get("title") ?? "").trim().slice(0, REVIEW_LIMITS.title),
    body: String(form.get("body") ?? "").trim().slice(0, REVIEW_LIMITS.body),
    rating: Number(form.get("rating")),
  };
  if (!Number.isInteger(values.rating) || values.rating < 1 || values.rating > 5) {
    return { error: "Choose a rating from 1 to 5 stars.", values };
  }

  const path = `/product/${slug}`;
  const host = storeHostFrom(await headers());
  if (!host) return { error: "This shop could not be found. Check the address and try again.", values };
  const who = await shopperIdentity(null);
  if (!who?.authorization) {
    return { error: "Sign in to write a review.", signIn: `/sign-in?next=${encodeURIComponent(path)}`, values };
  }

  try {
    await callAsShopper(
      host,
      who,
      (as) =>
        apiFetch(host, `/shop/products/${encodeURIComponent(slug)}/reviews`, {
          method: "POST",
          headers: { ...as, "content-type": "application/json" },
          body: JSON.stringify(values),
        }),
      path,
    );
  } catch (error) {
    if (error instanceof ApiError && error.status < 500) return { error: error.message, values };
    return { error: "We could not post your review just now. Please try again.", values };
  }

  revalidatePath(path);
  return { posted: true };
}
