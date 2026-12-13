import type { ReactNode } from "react";

export { Field } from "@/components/ui/field";

/** One of the checkout's four cards: billing, payment and delivery, the bag, the summary. */
export function CheckoutCard({
  title,
  action,
  children,
  className = "",
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`rounded-xl border border-border-subtle bg-bg-surface p-4 shadow-xs sm:p-6 ${className}`}>
      <div className="mb-5 flex items-center justify-between gap-4">
        <h2 className="text-h3 font-semibold tracking-tight text-text-primary">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

/** A bordered block inside a card, e.g. "Payment Method" in Payment & Delivery. */
export function CheckoutPanel({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="rounded-lg border border-border-subtle p-3.5 sm:p-4">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h3 className="text-small font-semibold text-text-primary">{title}</h3>
        {action}
      </div>
      {children}
    </div>
  );
}
