import { TbTruckDelivery } from "react-icons/tb";
import useIsMobile from "../../../hooks/useIsMobile";

type Props = {
  count: number;
  max: number;
  onClear: () => void;
  onBook: () => void;
  busy?: boolean;
  /** The courier's name on the button */
  label?: string;
};

const CLEAR = "shine inline-flex h-10 items-center rounded bg-white px-4 text-sm font-medium text-gray-700 ring-1 ring-inset ring-gray-200 transition-[color,background-color,transform] hover:bg-gray-50 active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-500 dark:bg-gray-900 dark:text-gray-300 dark:ring-gray-700 dark:hover:bg-white/5";
const BOOK = "shine inline-flex h-10 items-center gap-2 rounded bg-accent-500 px-4 text-sm font-semibold text-white transition-[color,background-color,transform] hover:bg-accent-600 active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-500 disabled:cursor-not-allowed disabled:opacity-60 disabled:active:scale-100";

/**
 * The selection summary on Ready to Ship: sticky under the table on desktop, a fixed
 * bottom bar on a phone. Renders nothing until something is selected.
 */
export default function BulkBookBar({ count, max, onClear, onBook, busy = false, label = "Steadfast" }: Props) {
  const isMobile = useIsMobile();
  if (count <= 0) return null;

  const position = isMobile
    ? "fixed inset-x-0 bottom-0 z-40 border-t px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]"
    : "sticky bottom-4 z-20 rounded-xl border px-4 py-3 shadow-theme-md";

  return (
    <div
      role="region"
      aria-label="Bulk booking"
      className={`${position} flex flex-wrap items-center justify-between gap-3 border-gray-200 bg-white dark:border-white/[0.08] dark:bg-gray-900`}
    >
      <p aria-live="polite" className="text-sm text-gray-600 dark:text-gray-300">
        <span className="font-semibold tabular-nums text-gray-900 dark:text-white/90">{count}</span> selected
        <span className="text-gray-400 dark:text-gray-500"> (max {max})</span>
      </p>
      <div className="flex shrink-0 items-center gap-2">
        <button type="button" className={CLEAR} onClick={onClear}>Clear</button>
        <button type="button" className={BOOK} onClick={onBook} disabled={busy}>
          <TbTruckDelivery className="size-4" aria-hidden="true" />
          Book {count} with {label}
        </button>
      </div>
    </div>
  );
}
