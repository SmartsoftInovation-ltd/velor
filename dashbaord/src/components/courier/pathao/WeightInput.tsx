type Props = {
  id: string;
  value: string;
  onChange: (v: string) => void;
  min?: number;
  max?: number;
  unit?: "kg";
  error?: string | null;
  label?: string;
  disabled?: boolean;
};

const inputClass =
  "h-11 w-full rounded-xl border border-gray-200 bg-white pl-3.5 pr-11 text-sm text-gray-800 shadow-theme-xs tabular-nums placeholder:text-gray-400 transition-colors focus:border-accent-400 focus:outline-none focus:ring-3 focus:ring-accent-500/15 disabled:cursor-not-allowed disabled:opacity-60 aria-invalid:border-error-300 aria-invalid:focus:border-error-400 aria-invalid:focus:ring-error-500/15 dark:border-gray-700 dark:bg-gray-900 dark:text-white/90 dark:placeholder:text-white/30 dark:aria-invalid:border-error-500/50";

// Parcel weight as typed (a string, so "2." stays editable); the form rules decide what is valid
const WeightInput = ({ id, value, onChange, min = 0.5, max = 10, unit = "kg", error = null, label = "Weight", disabled }: Props) => {
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-gray-700 dark:text-gray-300">{label}</label>
      <div className="relative">
        <input
          id={id}
          type="text"
          inputMode="decimal"
          autoComplete="off"
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${hintId} ${errorId}` : hintId}
          className={inputClass}
        />
        <span aria-hidden className="pointer-events-none absolute inset-y-0 right-3.5 flex items-center text-sm text-gray-500 dark:text-gray-400">
          {unit}
        </span>
      </div>
      <p id={hintId} className="mt-1.5 text-xs text-gray-500 dark:text-gray-400">{`${min}–${max} ${unit}`}</p>
      {error && <p id={errorId} className="mt-1.5 text-xs text-error-600 dark:text-error-400">{error}</p>}
    </div>
  );
};

export default WeightInput;
