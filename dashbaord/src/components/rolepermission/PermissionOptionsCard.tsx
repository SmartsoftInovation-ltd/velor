import { FaCheck, FaSlidersH } from "react-icons/fa";
import { PERMISSION_OPTIONS } from "../../config/permissionOptions";

// The "Additional Options" box shared by the user and role permission pages:
// one checkbox card per option, with a line on what it allows.
const PermissionOptionsCard = ({
  selected,
  onChange,
}: {
  selected: string[];
  onChange: (next: string[]) => void;
}) => {
  const toggle = (value: string) =>
    onChange(selected.includes(value) ? selected.filter((x) => x !== value) : [...selected, value]);

  return (
    <section className="rounded-2xl border border-gray-200 bg-white dark:border-gray-800 dark:bg-white/[0.03]">
      <header className="flex items-center gap-3 border-b border-gray-100 px-5 py-4 dark:border-gray-800">
        <span className="flex size-9 items-center justify-center rounded-xl bg-accent-50 text-accent-600 dark:bg-accent-500/15 dark:text-accent-400">
          <FaSlidersH className="size-4" />
        </span>
        <div className="min-w-0">
          <h3 className="text-base font-semibold text-gray-800 dark:text-white/90">Additional Options</h3>
          <p className="text-xs text-gray-500 dark:text-gray-400">Extra access on top of the module permissions above.</p>
        </div>
        <span className="ml-auto rounded-full bg-gray-100 px-2.5 py-1 text-xs font-semibold text-gray-600 dark:bg-white/5 dark:text-gray-400">
          {selected.filter((v) => PERMISSION_OPTIONS.some((o) => o.value === v)).length}/{PERMISSION_OPTIONS.length}
        </span>
      </header>

      <div className="grid gap-3 p-5 sm:grid-cols-2">
        {PERMISSION_OPTIONS.map((opt) => {
          const on = selected.includes(opt.value);
          return (
            <label
              key={opt.value}
              className={`group flex cursor-pointer items-start gap-3 rounded-xl border p-4 transition-all duration-150 ${
                on
                  ? "border-accent-300 bg-accent-50/70 ring-1 ring-inset ring-accent-200 dark:border-accent-500/40 dark:bg-accent-500/10 dark:ring-accent-500/20"
                  : "border-gray-200 hover:border-accent-300 hover:bg-gray-50 dark:border-gray-700 dark:hover:border-accent-500/40 dark:hover:bg-white/[0.02]"
              }`}
            >
              <input type="checkbox" className="peer sr-only" checked={on} onChange={() => toggle(opt.value)} />
              <span
                aria-hidden
                className={`mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-md border-2 transition-colors peer-focus-visible:ring-3 peer-focus-visible:ring-accent-500/30 ${
                  on
                    ? "border-accent-500 bg-accent-500 text-white"
                    : "border-gray-300 bg-white text-transparent group-hover:border-accent-400 dark:border-gray-600 dark:bg-gray-900"
                }`}
              >
                <FaCheck className="size-2.5" />
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-semibold text-gray-800 dark:text-white/90">{opt.label}</span>
                <span className="mt-0.5 block text-xs leading-relaxed text-gray-500 dark:text-gray-400">{opt.description}</span>
              </span>
            </label>
          );
        })}
      </div>
    </section>
  );
};

export default PermissionOptionsCard;
