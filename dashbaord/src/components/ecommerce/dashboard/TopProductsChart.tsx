import { TopProduct, formatNumber } from "./useDashboard";
import ProductRankList from "./ProductRankList";

// Best sellers in the Push Selling Products row style; the bar shows each
// row's quantity against the best seller.
export default function TopProductsChart({ data, reportTo }: { data: TopProduct[]; reportTo?: string }) {
  if (data.length === 0) {
    return (
      <div className="flex h-[300px] items-center justify-center text-sm text-gray-400 dark:text-gray-500">
        No products sold yet.
      </div>
    );
  }

  const maxQty = Math.max(...data.map((d) => d.quantity), 1);

  return (
    <ProductRankList
      reportTo={reportTo}
      items={data.map((row, i) => ({
        key: `${row.barcode ?? row.name}-${i}`,
        name: row.name,
        barcode: row.barcode,
        size: row.size,
        color: row.color,
        share: row.quantity / maxQty,
        metrics: [{ label: "Sold", value: formatNumber(row.quantity), tone: "accent" }],
      }))}
    />
  );
}
