import { CheckoutCard, Field } from "@/components/checkout/checkout-section";
import { FieldError } from "@/components/checkout/field-error";
import { Input } from "@/components/ui/input";
import type { CheckoutField } from "@/lib/checkout";
import type { CheckoutDraft } from "@/lib/checkout-draft";

const CITIES = ["Dhaka", "Chattogram", "Sylhet", "Khulna", "Rajshahi"] as const;

const BOX =
  "w-full rounded-md border border-border-default bg-bg-surface px-3 text-body text-text-primary shadow-xs transition-colors duration-150 ease-out placeholder:text-text-tertiary hover:border-border-strong focus-visible:border-border-brand focus-visible:outline-none";

type Props = { errors?: Partial<Record<CheckoutField, string>>; draft?: CheckoutDraft | null };

/** Who the order is for and where it goes. Plain inputs read by the form on submit; errors come back from the server. */
export function BillingForm({ errors = {}, draft }: Props) {
  return (
    <CheckoutCard title="Delivery information" className="h-full">
      <div className="grid gap-4">
        <Field label="Full name" required htmlFor="checkout-full-name">
          <Input
            id="checkout-full-name"
            name="fullName"
            defaultValue={draft?.fullName}
            required
            autoComplete="name"
            placeholder="আপনার পূর্ণ নাম"
            aria-invalid={Boolean(errors.fullName)}
          />
          <FieldError message={errors.fullName} />
        </Field>

        <Field label="Mobile number" required htmlFor="checkout-phone" hint="The courier will call this number before delivery.">
          <Input
            id="checkout-phone"
            name="phone"
            required
            type="tel"
            defaultValue={draft?.phone}
            aria-invalid={Boolean(errors.phone)}
            autoComplete="tel"
            placeholder="01XXXXXXXXX"
          />
          <FieldError message={errors.phone} />
        </Field>

        <Field label="Email (optional)" htmlFor="checkout-email">
          <Input
            id="checkout-email"
            name="email"
            type="email"
            defaultValue={draft?.email}
            aria-invalid={Boolean(errors.email)}
            autoComplete="email"
            placeholder="you@example.com"
          />
          <FieldError message={errors.email} />
        </Field>

        <Field label="District" required htmlFor="checkout-city">
          {/* Native select: the browser owns the choice; the form reads it on submit */}
          <div className="relative">
            <select
              id="checkout-city"
              name="city"
              defaultValue={draft?.city}
              autoComplete="address-level2"
              className={`${BOX} h-10 appearance-none`}
            >
              {CITIES.map((city) => (
                <option key={city}>{city}</option>
              ))}
            </select>
            <span aria-hidden="true" className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-text-tertiary">
              ▾
            </span>
          </div>
          <FieldError message={errors.city} />
        </Field>

        <Field label="Full address" required htmlFor="checkout-address">
          <textarea
            id="checkout-address"
            name="address"
            rows={4}
            defaultValue={draft?.address}
            required
            autoComplete="street-address"
            placeholder="বাসা, রোড, এলাকা"
            aria-invalid={Boolean(errors.address)}
            className={`${BOX} resize-none py-2.5`}
          />
          <FieldError message={errors.address} />
        </Field>
      </div>
    </CheckoutCard>
  );
}
