import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

// Row heights match the client's reference POS: the two money totals are 55px,
// everything else 43px.
const ROW_HEIGHT = {
  md: "h-[43px] [&>input]:text-sm",
  lg: "h-[55px] [&>input]:text-[22px] [&>input]:font-bold",
} as const;

interface SummaryRowProps {
  label: ReactNode;
  children: ReactNode;
  emphasis?: boolean;
  invalid?: boolean;
  size?: keyof typeof ROW_HEIGHT;
}

/** One line of the bill: a grey label cell joined to its field inside one border. */
export function SummaryRow({ label, children, emphasis, invalid, size = "md" }: SummaryRowProps) {
  return (
    <div
      className={`flex items-stretch overflow-hidden rounded-md border transition-colors focus-within:border-accent-500 focus-within:ring-2 focus-within:ring-accent-500/20 ${
        invalid ? "border-red-500" : "border-gray-300 dark:border-gray-600"
      } ${ROW_HEIGHT[size]} [&>input]:h-full [&>input]:min-w-0 [&>input]:rounded-none [&>input]:border-0 [&>input]:px-2.5 [&>input]:focus:ring-0`}
    >
      <span
        className={`flex w-[42%] shrink-0 flex-wrap content-center items-center gap-x-1.5 border-r border-gray-300 bg-gray-100 px-2.5 text-[11px] font-bold uppercase leading-tight tracking-wide dark:border-gray-600 dark:bg-gray-700 ${
          emphasis ? "text-accent-700 dark:text-accent-400" : "text-gray-600 dark:text-gray-300"
        }`}
      >
        {label}
      </span>
      {children}
    </div>
  );
}

/**
 * The sales forms' right column. From lg up it scrolls on its own with the
 * scrollbar hidden; a fade at the bottom shows there is more below.
 */
export function SalesSummaryPanel({ children }: { children: ReactNode }) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [hasMore, setHasMore] = useState(false);

  const measure = useCallback(() => {
    const el = scrollRef.current;
    if (el) setHasMore(el.scrollHeight - el.scrollTop - el.clientHeight > 4);
  }, []);

  // Rows come and go (limit warnings, payment type), so measure on every render too
  useEffect(measure);
  useEffect(() => {
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [measure]);

  // The wheel changes a focused number field; scrolling must never change an amount
  const blurNumberField = () => {
    const active = document.activeElement;
    if (
      active instanceof HTMLInputElement &&
      active.type === "number" &&
      scrollRef.current?.contains(active)
    ) {
      active.blur();
    }
  };

  return (
    <div className="relative flex min-h-0 w-full shrink-0 flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white lg:w-72 lg:rounded-none lg:border-0 lg:border-l lg:shadow-none xl:w-80">
      <div
        ref={scrollRef}
        data-testid="sales-summary-scroll"
        onScroll={measure}
        onWheel={blurNumberField}
        className="no-scrollbar flex min-h-0 flex-1 flex-col gap-1.5 p-3 lg:overflow-y-auto lg:overscroll-contain [&>*]:shrink-0"
      >
        {children}
      </div>
      {hasMore && (
        <div
          aria-hidden="true"
          data-testid="sales-summary-more"
          className="pointer-events-none absolute inset-x-0 bottom-0 hidden h-10 bg-gradient-to-t from-white to-transparent dark:from-gray-800 lg:block"
        />
      )}
    </div>
  );
}
