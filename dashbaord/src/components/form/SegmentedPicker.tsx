import type { ReactNode } from "react";
import { FaPercent } from "react-icons/fa";

// Segmented choice instead of a dropdown: every option is visible at once
export function SegmentedPicker<T extends string>({ label, value, options, onChange, hint }: {
  label: string;
  value: T;
  options: { value: T; label: string; icon?: ReactNode }[];
  onChange: (value: T) => void;
  hint?: ReactNode;
}) {
  return (
    <div>
      <div
        role="radiogroup"
        aria-label={label}
        className="grid h-11 gap-1 rounded-xl border border-gray-200 bg-gray-50 p-1 dark:border-gray-700 dark:bg-white/[0.03]"
        style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
      >
        {options.map((option) => {
          const selected = value === option.value;
          return (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => onChange(option.value)}
              className={`flex min-w-0 items-center justify-center gap-1.5 rounded-lg px-1.5 text-sm font-semibold transition-all ${
                selected
                  ? "bg-white text-accent-700 shadow-theme-xs ring-1 ring-accent-500/30 dark:bg-accent-500/15 dark:text-accent-400"
                  : "text-gray-500 hover:bg-white/60 hover:text-gray-700 dark:text-gray-400 dark:hover:bg-white/5"
              }`}
            >
              {option.icon && <span className={`shrink-0 ${selected ? "text-accent-500" : "text-gray-400"}`}>{option.icon}</span>}
              <span className="truncate">{option.label}</span>
            </button>
          );
        })}
      </div>
      {hint && <p className="mt-1.5 text-xs text-gray-500 dark:text-gray-400">{hint}</p>}
    </div>
  );
}

/** Retail and wholesale price: a margin in percent, or a fixed taka amount */
export const PRICE_TYPES: { value: "Percentage" | "TK"; label: string; icon: ReactNode }[] = [
  { value: "Percentage", label: "Percent", icon: <FaPercent className="size-3" /> },
  { value: "TK", label: "TK", icon: <span className="text-sm font-bold leading-none">৳</span> },
];
