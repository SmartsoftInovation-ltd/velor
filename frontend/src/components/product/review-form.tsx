"use client";

import { useActionState, useState } from "react";
import Link from "next/link";
import { FormAlert } from "@/components/auth/form-alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { submitReviewAction, type ReviewFormState } from "@/lib/actions/review";
import { cn } from "@/lib/cn";

const STARS = [1, 2, 3, 4, 5];

/** The Reviews tab form for product `slug`; posts as the signed-in shopper and shows at once. */
export function ReviewForm({ slug }: { slug: string }) {
  const [state, action, pending] = useActionState<ReviewFormState, FormData>(
    submitReviewAction.bind(null, slug),
    {},
  );
  // A new key after posting clears the form
  return <ReviewFields key={state.posted ? "posted" : "draft"} state={state} action={action} pending={pending} />;
}

function ReviewFields({
  state,
  action,
  pending,
}: {
  state: ReviewFormState;
  action: (form: FormData) => void;
  pending: boolean;
}) {
  const [rating, setRating] = useState(state.values?.rating ?? 0);
  const [hovered, setHovered] = useState(0);

  const shown = hovered || rating;

  return (
    <form action={action} className="space-y-4 rounded-lg border border-border-subtle bg-bg-sunken p-5">
      <input type="hidden" name="rating" value={rating} />
      <div className="space-y-1">
        <h3 className="text-body font-semibold text-text-primary">Write a review</h3>
        <p className="text-small text-text-secondary">
          Share how it fits and how it has held up. Sign in to post; your
          review shows here right away.
        </p>
      </div>

      {state.posted ? (
        <p role="status" className="rounded-md border border-success-solid/30 bg-success-subtle px-3 py-2.5 text-small text-success-text">
          Thanks! Your review is posted.
        </p>
      ) : null}
      {state.error ? (
        <FormAlert>
          {state.error}
          {state.signIn ? (
            <>
              {" "}
              <Link href={state.signIn} className="font-medium underline">Sign in</Link>
            </>
          ) : null}
        </FormAlert>
      ) : null}

      <fieldset className="space-y-2">
        <legend className="text-small font-medium text-text-secondary">
          Your rating
        </legend>
        <div className="-ml-2 flex flex-wrap items-center" onMouseLeave={() => setHovered(0)}>
          {STARS.map((value) => (
            <button
              key={value}
              type="button"
              onClick={() => setRating(value)}
              onMouseEnter={() => setHovered(value)}
              aria-label={`${value} star${value > 1 ? "s" : ""}`}
              aria-pressed={rating === value}
              className="flex size-10 items-center justify-center rounded-md transition-transform duration-150 hover:scale-110"
            >
              <svg
                viewBox="0 0 24 24"
                aria-hidden="true"
                className={cn(
                  "size-6 transition-colors duration-150",
                  value <= shown ? "fill-warning-solid" : "fill-border-default",
                )}
              >
                <path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z" />
              </svg>
            </button>
          ))}
          {rating ? (
            <span className="ml-2 text-small text-text-secondary">
              {rating} of 5
            </span>
          ) : null}
        </div>
      </fieldset>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <label htmlFor="review-name" className="text-small font-medium text-text-secondary">
            Name
          </label>
          <Input id="review-name" name="name" placeholder="How it appears publicly" maxLength={60} defaultValue={state.values?.name} />
        </div>
        <div className="space-y-1.5">
          <label htmlFor="review-title" className="text-small font-medium text-text-secondary">
            Headline
          </label>
          <Input id="review-title" name="title" placeholder="Sum it up in a line" maxLength={120} defaultValue={state.values?.title} />
        </div>
      </div>

      <div className="space-y-1.5">
        <label htmlFor="review-body" className="text-small font-medium text-text-secondary">
          Review
        </label>
        <textarea
          id="review-body"
          name="body"
          rows={4}
          maxLength={2000}
          defaultValue={state.values?.body}
          placeholder="What did you think of the fit, fabric and finish?"
          className="w-full rounded-md border border-border-default bg-bg-surface px-3 py-2 text-body text-text-primary shadow-xs transition-colors duration-150 placeholder:text-text-tertiary hover:border-border-strong focus-visible:border-border-brand focus-visible:shadow-none focus-visible:outline-none"
        />
      </div>

      <Button type="submit" variant="primary" disabled={!rating || pending}>
        {pending ? "Posting…" : "Submit review"}
      </Button>
    </form>
  );
}
