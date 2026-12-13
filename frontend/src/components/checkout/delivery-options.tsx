import { CheckoutPanel } from "@/components/checkout/checkout-section";
import { FieldError } from "@/components/checkout/field-error";
import type { DeliveryOption } from "@/lib/checkout";
import { taka } from "@/lib/money";

type Props = {
  options: DeliveryOption[];
  selected: string;
  onSelect: (id: string) => void;
  error?: string;
};

/* The shop's own delivery options, from GET /shop/delivery-options. The price
   shown is a preview; the order is charged what the shop has on record. */
export function DeliveryOptions({ options, selected, onSelect, error }: Props) {
  return (
    <CheckoutPanel title="Delivery Option">
      {options.length ? (
        <fieldset className="space-y-1">
          <legend className="sr-only">Delivery method</legend>
          {options.map((option) => (
            <label
              key={option._id}
              htmlFor={`delivery-${option._id}`}
              className="flex cursor-pointer items-center gap-3 min-h-10 rounded-md px-1 py-2 text-small text-text-primary transition-colors duration-150 hover:bg-bg-hover"
            >
              <input
                type="radio"
                name="deliveryChargeId"
                id={`delivery-${option._id}`}
                value={option._id}
                checked={selected === option._id}
                onChange={() => onSelect(option._id)}
                className="size-4 shrink-0 accent-[var(--color-brand-500)]"
              />
              <span className="min-w-0 flex-1">
                {option.name}{" "}
                <span className="tabular text-text-secondary">
                  ({option.charge ? `${taka(option.charge)}` : "Free"})
                </span>
                {option.description ? (
                  <span className="block text-caption text-text-tertiary">{option.description}</span>
                ) : null}
              </span>
            </label>
          ))}
        </fieldset>
      ) : (
        <p className="text-small text-text-secondary">Delivery is arranged by the shop after you order.</p>
      )}
      <FieldError message={error} />
    </CheckoutPanel>
  );
}
