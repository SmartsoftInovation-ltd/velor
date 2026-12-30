import { useRef, type ReactNode } from "react";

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
 * The sales forms' right column. It is as tall as its rows and never scrolls on
 * its own: the whole page does.
 */
export function SalesSummaryPanel({ children }: { children: ReactNode }) {
  const panelRef = useRef<HTMLDivElement>(null);

  // The wheel changes a focused number field; scrolling must never change an amount
  const blurNumberField = () => {
    const active = document.activeElement;
    if (
      active instanceof HTMLInputElement &&
      active.type === "number" &&
      panelRef.current?.contains(active)
    ) {
      active.blur();
    }
  };

  return (
    <div
      ref={panelRef}
      onWheel={blurNumberField}
      className="flex w-full shrink-0 flex-col gap-1.5 rounded-2xl border border-gray-200 bg-white p-3 shadow-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white lg:w-72 lg:rounded-none lg:border-0 lg:border-l lg:shadow-none xl:w-80 [&>*]:shrink-0"
    >
      {children}
    </div>
  );
}
