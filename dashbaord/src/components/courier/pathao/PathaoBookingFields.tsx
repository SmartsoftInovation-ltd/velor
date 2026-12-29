import { useId } from "react";
import { courierApi } from "../api";
import { ck } from "../queryKeys";
import ChargeQuote from "./ChargeQuote";
import LocationPicker from "./LocationPicker";
import StorePicker from "./StorePicker";
import WeightInput from "./WeightInput";
import type { PathaoForm } from "./pathaoBookingForm";
import type { PathaoDeliverySpeed, PathaoItemType, QuoteInput } from "../types";

type Props = {
  provider: string;
  form: PathaoForm;
  onChange: (patch: Partial<PathaoForm>) => void;
  messageFor: (key: string) => string | null;
  /** The cash to collect as the form has it now (null while the box is not a number) */
  codAmount: number | null;
  disabled?: boolean;
};

export const ITEM_TYPES: { value: PathaoItemType; label: string }[] = [
  { value: "parcel", label: "Parcel" },
  { value: "document", label: "Document" },
];
export const SPEEDS: { value: PathaoDeliverySpeed; label: string }[] = [
  { value: "normal", label: "Normal (48 h)" },
  { value: "on_demand", label: "On demand (12 h)" },
];

const labelClass = "mb-1.5 block text-sm font-medium text-gray-700 dark:text-gray-300";
const errorClass = "mt-1.5 text-xs text-error-600 dark:text-error-400";
const inputClass =
  "h-11 w-full rounded-xl border border-gray-200 bg-white px-3.5 text-sm text-gray-800 shadow-theme-xs tabular-nums placeholder:text-gray-400 transition-colors focus:border-accent-400 focus:outline-none focus:ring-3 focus:ring-accent-500/15 disabled:cursor-not-allowed disabled:opacity-60 aria-invalid:border-error-300 dark:border-gray-700 dark:bg-gray-900 dark:text-white/90";

// What the quote asks for; without a city and a zone there is nothing to price (Pathao may still match the zone later)
export const quoteInputOf = (provider: string, form: PathaoForm, codAmount: number | null): QuoteInput | null => {
  const zoneId = form.destination?.zoneId ?? null;
  const weight = Number(form.weightKg);
  if (!form.destination || zoneId === null || !Number.isFinite(weight) || form.weightKg.trim() === "" || weight > 10) return null;
  return {
    provider,
    ...(form.storeId && { storeId: form.storeId }),
    itemType: form.itemType,
    deliverySpeed: form.deliverySpeed,
    weightKg: weight,
    cityId: form.destination.cityId,
    zoneId,
    codAmount: codAmount ?? 0,
  };
};

export function Choice<T extends string>({ name, legend, options, value, onChange, disabled, error }: {
  name: string; legend: string; options: { value: T; label: string }[]; value: T; onChange: (v: T) => void;
  disabled?: boolean; error?: string | null;
}) {
  const errorId = `${name}-error`;
  return (
    <fieldset disabled={disabled} aria-describedby={error ? errorId : undefined} className="min-w-0">
      <legend className={labelClass}>{legend}</legend>
      <div className="grid grid-cols-2 gap-3">
        {options.map((o) => (
          <label
            key={o.value}
            className={`flex h-11 cursor-pointer items-center gap-2.5 rounded-xl border px-3.5 text-sm transition-colors has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-accent-500/30 has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60 ${
              value === o.value
                ? "border-accent-400 bg-accent-50/60 text-gray-900 dark:border-accent-500/40 dark:bg-accent-500/10 dark:text-white/90"
                : "border-gray-200 text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-white/5"
            }`}
          >
            <input
              type="radio"
              name={name}
              value={o.value}
              checked={value === o.value}
              onChange={() => onChange(o.value)}
              className="size-4 accent-accent-500"
            />
            <span className="min-w-0 truncate">{o.label}</span>
          </label>
        ))}
      </div>
      {error && <p id={errorId} className={errorClass}>{error}</p>}
    </fieldset>
  );
}

// Pathao's part of the Book modal: pickup store, where it goes, and what the parcel is
const PathaoBookingFields = ({ provider, form, onChange, messageFor, codAmount, disabled }: Props) => {
  const id = useId();
  const destinationError = messageFor("destination.cityId") ?? messageFor("destination.zoneId") ?? messageFor("destination");
  const quantityError = messageFor("itemQuantity");

  return (
    <div className="space-y-5">
      <StorePicker
        value={form.storeId}
        onChange={(storeId) => onChange({ storeId })}
        disabled={disabled}
        queryKey={ck.courierStores(provider)}
        queryFn={() => courierApi.courierStores(provider)}
        error={messageFor("storeId")}
      />

      <div>
        <LocationPicker
          provider={provider}
          value={form.destination}
          onChange={(destination) => onChange({ destination })}
          suggestedCityName={form.destination?.cityName ?? null}
          disabled={disabled}
        />
        {destinationError && <p role="alert" className={errorClass}>{destinationError}</p>}
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <WeightInput
          id={`${id}-weight`}
          value={form.weightKg}
          onChange={(weightKg) => onChange({ weightKg })}
          error={messageFor("weightKg")}
          disabled={disabled}
        />
        <div>
          <label htmlFor={`${id}-qty`} className={labelClass}>Quantity</label>
          <input
            id={`${id}-qty`}
            type="text"
            inputMode="numeric"
            autoComplete="off"
            value={form.itemQuantity}
            disabled={disabled}
            onChange={(e) => onChange({ itemQuantity: e.target.value })}
            aria-invalid={quantityError ? true : undefined}
            aria-describedby={quantityError ? `${id}-qty-error` : undefined}
            className={inputClass}
          />
          {quantityError && <p id={`${id}-qty-error`} className={errorClass}>{quantityError}</p>}
        </div>
      </div>

      <div className="grid gap-5 sm:grid-cols-2">
        <Choice
          name={`${id}-type`}
          legend="Item type"
          options={ITEM_TYPES}
          value={form.itemType}
          onChange={(itemType) => onChange({ itemType })}
          disabled={disabled}
          error={messageFor("itemType")}
        />
        <Choice
          name={`${id}-speed`}
          legend="Delivery speed"
          options={SPEEDS}
          value={form.deliverySpeed}
          onChange={(deliverySpeed) => onChange({ deliverySpeed })}
          disabled={disabled}
          error={messageFor("deliverySpeed")}
        />
      </div>

      <div className="rounded-xl bg-gray-50 px-4 py-3 dark:bg-white/[0.03]">
        <ChargeQuote input={quoteInputOf(provider, form, codAmount)} />
      </div>
    </div>
  );
};

export default PathaoBookingFields;
