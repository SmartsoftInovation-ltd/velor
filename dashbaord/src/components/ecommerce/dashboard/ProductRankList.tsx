import type { ReactNode } from "react";
import { Link } from "react-router";
import { FiArrowRight } from "react-icons/fi";

export interface ProductRankMetric {
  label: string;
  value: ReactNode;
  /** "accent" for the figure the box is about, "warning" for stock that needs moving */
  tone?: "default" | "accent" | "warning";
}

export interface ProductRankItem {
  key: string;
  name: string;
  barcode?: string | null;
  size?: string | null;
  color?: string | null;
  metrics: ProductRankMetric[];
  /** 0–1: fills a bar under the details (e.g. quantity against the best seller) */
  share?: number;
}

// Items with no size or color often store the words "N/A"
const present = (value?: string | null) => (value && value !== "N/A" ? value : null);

const METRIC_TONE: Record<NonNullable<ProductRankMetric["tone"]>, string> = {
  default: "bg-gray-50 text-gray-700 ring-gray-200/70 dark:bg-white/[0.04] dark:text-gray-300 dark:ring-white/10",
  accent: "bg-accent-50 text-accent-700 ring-accent-100 dark:bg-accent-500/15 dark:text-accent-400 dark:ring-accent-500/20",
  warning: "bg-warning-50 text-warning-700 ring-warning-100 dark:bg-warning-500/15 dark:text-warning-400 dark:ring-warning-500/20",
};

const Chip = ({ children, mono = false }: { children: ReactNode; mono?: boolean }) => (
  <span
    className={`inline-flex max-w-full items-center truncate rounded-md bg-gray-100 px-1.5 py-0.5 text-[11px] font-medium text-gray-600 dark:bg-white/[0.06] dark:text-gray-400 ${
      mono ? "font-mono tracking-tight" : ""
    }`}
  >
    {children}
  </span>
);

// The row list shared by the Top Selling and Push Selling boxes: a rank, the
// product with its barcode / size / color chips, and the box's figures on the right.
const ProductRankList = ({ items, reportTo }: { items: ProductRankItem[]; reportTo?: string }) => (
  <>
    <ol className="space-y-1">
      {items.map((item, index) => {
        const size = present(item.size);
        const color = present(item.color);
        const barcode = present(item.barcode);
        return (
          <li
            key={item.key}
            className="flex items-center gap-3 rounded-xl px-2 py-2.5 transition-colors hover:bg-gray-50 dark:hover:bg-white/[0.03]"
          >
            <span
              className={`flex size-8 shrink-0 items-center justify-center rounded-lg text-xs font-bold tabular-nums ${
                index === 0
                  ? "bg-accent-500 text-white shadow-[0_4px_10px_-4px_rgba(15,157,99,0.7)]"
                  : index < 3
                    ? "bg-accent-50 text-accent-700 dark:bg-accent-500/15 dark:text-accent-400"
                    : "bg-gray-100 text-gray-500 dark:bg-white/[0.06] dark:text-gray-400"
              }`}
            >
              {index + 1}
            </span>

            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-gray-800 dark:text-white/90" title={item.name}>
                {item.name}
              </p>
              {(barcode || size || color) && (
                <div className="mt-1 flex min-w-0 flex-wrap items-center gap-1">
                  {barcode && <Chip mono>{barcode}</Chip>}
                  {size && <Chip>Size {size}</Chip>}
                  {color && <Chip>{color}</Chip>}
                </div>
              )}
              {item.share !== undefined && (
                <div aria-hidden className="mt-2 h-1 overflow-hidden rounded-full bg-gray-100 dark:bg-white/[0.06]">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-accent-400 to-accent-600"
                    style={{ width: `${Math.max(item.share * 100, 4)}%` }}
                  />
                </div>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              {item.metrics.map((metric) => (
                <span
                  key={metric.label}
                  className={`flex min-w-[52px] flex-col items-center rounded-lg px-2 py-1 ring-1 ring-inset ${METRIC_TONE[metric.tone ?? "default"]}`}
                >
                  <span className="text-sm font-bold leading-tight tabular-nums">{metric.value}</span>
                  <span className="text-[10px] font-medium uppercase tracking-wide opacity-70">{metric.label}</span>
                </span>
              ))}
            </div>
          </li>
        );
      })}
    </ol>
    {reportTo && (
      <div className="mt-3 border-t border-gray-100 pt-3 dark:border-gray-800">
        <Link
          to={reportTo}
          className="group inline-flex items-center gap-1 text-xs font-semibold text-accent-600 hover:text-accent-700 dark:text-accent-400"
        >
          View report
          <FiArrowRight className="size-3 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
        </Link>
      </div>
    )}
  </>
);

export default ProductRankList;
