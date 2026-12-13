"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { ArrowRightIcon } from "@/components/ui/icons";
import { Input } from "@/components/ui/input";
import { subscribeAction, type SubscribeState } from "@/lib/actions/newsletter";

/** The footer's mailing-list box; the address is kept for this store only */
export function FooterNewsletter() {
  const [state, action, pending] = useActionState<SubscribeState, FormData>(subscribeAction, {});
  // React resets the form after each submit; a refused address comes back via defaultValue

  return (
    <div className="grid gap-6 border-b border-border-subtle py-10 lg:grid-cols-2 lg:items-center lg:gap-12 footer-compact:hidden">
      <div className="space-y-1.5">
        <h2 id="newsletter-heading" className="text-h3 font-semibold tracking-tight text-text-primary">
          Get the drop before it sells out
        </h2>
        <p className="text-small text-text-secondary">
          New arrivals, restocks and member-only offers. One email a week, no noise.
        </p>
      </div>

      <form action={action} noValidate aria-labelledby="newsletter-heading" className="w-full max-w-md space-y-2 lg:ml-auto">
        {/* Stacked on a phone: a 320px row can't hold the field and a labelled button */}
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input
            name="email"
            type="email"
            aria-label="Email address"
            placeholder="you@example.com"
            autoComplete="email"
            maxLength={254}
            required
            defaultValue={state.email}
            aria-invalid={Boolean(state.error)}
            aria-describedby="newsletter-message"
            pill
            className="min-w-0 sm:flex-1"
          />
          <Button type="submit" variant="primary" pill iconEnd={<ArrowRightIcon />} disabled={pending} aria-busy={pending}>
            {pending ? "Subscribing…" : "Subscribe"}
          </Button>
        </div>
        <p
          id="newsletter-message"
          role={state.error ? "alert" : "status"}
          className={state.error ? "text-small text-danger-text" : "text-small text-success-text"}
        >
          {state.error ?? (state.result === "already" ? "Already subscribed" : state.result === "subscribed" ? "Subscribed" : "")}
        </p>
      </form>
    </div>
  );
}
