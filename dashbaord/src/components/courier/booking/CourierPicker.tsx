import { useId } from "react";
import { rememberProvider } from "../hooks/useCouriers";
import type { ConnectedCourier } from "../types";

type Props = { value: string; onChange: (provider: string) => void; couriers: ConnectedCourier[]; disabled?: boolean };

// Which courier books this order. With a single connected courier there is nothing to choose, so it renders nothing.
const CourierPicker = ({ value, onChange, couriers, disabled }: Props) => {
  const id = useId();
  if (couriers.length < 2) return null;

  const choose = (provider: string) => {
    rememberProvider(provider);
    onChange(provider);
  };

  return (
    <fieldset disabled={disabled} className="min-w-0">
      <legend className="mb-1.5 block text-sm font-medium text-gray-700 dark:text-gray-300">Courier</legend>
      <div className="grid grid-cols-2 gap-3">
        {couriers.map((c) => {
          const checked = value === c.provider;
          return (
            <label
              key={c.provider}
              className={`flex h-11 cursor-pointer items-center gap-2.5 rounded-xl border px-3.5 text-sm transition-colors has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-accent-500/30 has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60 ${
                checked
                  ? "border-accent-400 bg-accent-50/60 text-gray-900 dark:border-accent-500/40 dark:bg-accent-500/10 dark:text-white/90"
                  : "border-gray-200 text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-white/5"
              }`}
            >
              <input
                type="radio"
                name={`${id}-courier`}
                value={c.provider}
                checked={checked}
                onChange={() => choose(c.provider)}
                className="size-4 accent-accent-500"
              />
              <span className="min-w-0 truncate">{c.label}</span>
              {c.environment === "sandbox" && (
                <span className="ml-auto shrink-0 rounded bg-warning-50 px-1.5 py-0.5 text-[11px] font-semibold text-warning-700 dark:bg-warning-500/15 dark:text-warning-400">
                  SANDBOX
                </span>
              )}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
};

export default CourierPicker;
