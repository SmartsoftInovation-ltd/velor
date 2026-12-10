import { TopProduct, formatCompact, formatNumber } from "./useDashboard";

// Same row layout as the Push Selling Products box: the name on top, barcode ·
// size · color under it, and a bar showing each row's quantity against the best seller.
export default function TopProductsChart({ data }: { data: TopProduct[] }) {
  if (data.length === 0) {
    return (
      <div className="flex h-[300px] items-center justify-center text-sm text-gray-400 dark:text-gray-500">
        No products sold yet.
      </div>
    );
  }

  const maxQty = Math.max(...data.map((d) => d.quantity), 1);

  return (
    <>
      <div className="grid grid-cols-[1fr_40px_60px] gap-2 border-b border-gray-100 pb-2 text-xs font-medium text-gray-500 sm:grid-cols-[1fr_56px_72px] sm:gap-3 dark:border-gray-800 dark:text-gray-400">
        <span>Product</span>
        <span className="text-right">Sold</span>
        <span className="text-right">Revenue</span>
      </div>
      <ul className="divide-y divide-gray-100 dark:divide-gray-800">
        {data.map((row, i) => {
          const details = [row.barcode, row.size, row.color].filter(Boolean).join(" · ");
          return (
            <li
              key={`${row.barcode ?? row.name}-${i}`}
              className="grid grid-cols-[1fr_40px_60px] items-center gap-2 py-2.5 text-sm sm:grid-cols-[1fr_56px_72px] sm:gap-3"
            >
              <span className="min-w-0">
                <span className="block truncate font-medium text-gray-800 dark:text-white/90" title={row.name}>
                  {row.name}
                </span>
                {details && <span className="block truncate text-xs text-gray-500 dark:text-gray-400">{details}</span>}
                <span aria-hidden className="mt-1.5 block h-1.5 overflow-hidden rounded-full bg-gray-100 dark:bg-white/[0.06]">
                  <span
                    className="block h-full rounded-full bg-accent-500"
                    style={{ width: `${(row.quantity / maxQty) * 100}%` }}
                  />
                </span>
              </span>
              <span className="text-right font-semibold tabular-nums text-gray-800 dark:text-white/90">
                {formatNumber(row.quantity)}
              </span>
              <span className="text-right tabular-nums text-gray-600 dark:text-gray-300">{formatCompact(row.revenue)}</span>
            </li>
          );
        })}
      </ul>
    </>
  );
}
