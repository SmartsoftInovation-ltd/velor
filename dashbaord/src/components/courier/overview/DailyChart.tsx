import { useId, useMemo } from "react";
import Chart from "react-apexcharts";
import type { ApexOptions } from "apexcharts";
import moment from "moment";
import { useTheme } from "../../../context/ThemeContext";
import type { Overview } from "../types";

// Neutral for the volume, the one accent for the good outcome, a warm tone for the loss.
// Each colour is at least 3:1 against the panel it is drawn on (checked in DailyChart.test.tsx)
export const SERIES_COLORS = {
  light: ["#475467", "#0c8553", "#b54708"],
  dark: ["#98a2b3", "#2fae78", "#f79009"],
} as const;
// The panel background behind the chart: white, or white at 3% over gray-900
export const CHART_BG = { light: "#ffffff", dark: "#171e2e" } as const;
const DAY_PX = 28;

const longDay = (iso: string) => moment(iso, "YYYY-MM-DD").format("DD MMM YYYY");

/**
 * Daily bars (booked, delivered, cancelled). The drawing is hidden from assistive tech; a visually
 * hidden table with the same numbers describes it, and the wrapper points at it.
 */
export default function DailyChart({ daily }: { daily: Overview["daily"] }) {
  const { theme } = useTheme();
  const dark = theme === "dark";
  const tableId = useId();

  const series = useMemo(
    () => [
      { name: "Booked", data: daily.map((d) => d.booked) },
      { name: "Delivered", data: daily.map((d) => d.delivered) },
      { name: "Cancelled", data: daily.map((d) => d.cancelled) },
    ],
    [daily],
  );
  const options: ApexOptions = useMemo(
    () => ({
      chart: { type: "bar", fontFamily: "Outfit, sans-serif", height: 288, toolbar: { show: false }, zoom: { enabled: false }, background: "transparent", animations: { enabled: false } },
      theme: { mode: dark ? "dark" : "light" },
      colors: [...SERIES_COLORS[dark ? "dark" : "light"]],
      plotOptions: { bar: { columnWidth: "70%", borderRadius: 2 } },
      dataLabels: { enabled: false },
      stroke: { show: true, width: 2, colors: ["transparent"] },
      legend: { position: "top", horizontalAlign: "left", fontSize: "12px", markers: { size: 6, shape: "square" as never }, labels: { colors: dark ? "#98a2b3" : "#475467" } },
      grid: { borderColor: dark ? "rgba(255,255,255,0.08)" : "#eaecf0", strokeDashArray: 4, yaxis: { lines: { show: true } }, xaxis: { lines: { show: false } } },
      xaxis: {
        categories: daily.map((d) => moment(d.date, "YYYY-MM-DD").format("DD MMM")),
        tickAmount: Math.min(daily.length, 12),
        labels: { rotate: 0, hideOverlappingLabels: true, style: { colors: dark ? "#98a2b3" : "#667085", fontSize: "11px" } },
        axisBorder: { show: false }, axisTicks: { show: false },
      },
      yaxis: { min: 0, forceNiceScale: true, decimalsInFloat: 0, labels: { style: { colors: dark ? "#98a2b3" : "#667085", fontSize: "11px" } } },
      tooltip: { shared: true, intersect: false },
    }),
    [dark, daily],
  );

  return (
    <div role="group" aria-label="Daily shipments chart" aria-describedby={tableId} className="overflow-x-auto">
      <div aria-hidden="true" style={{ minWidth: Math.max(daily.length * DAY_PX, 480) }}>
        <Chart options={options} series={series} type="bar" height={288} />
      </div>
      <table id={tableId} className="sr-only">
        <caption>Daily shipments: booked, delivered and cancelled per day</caption>
        <thead>
          <tr><th scope="col">Date</th><th scope="col">Booked</th><th scope="col">Delivered</th><th scope="col">Cancelled</th></tr>
        </thead>
        <tbody>
          {daily.map((d) => (
            <tr key={d.date}>
              <th scope="row">{longDay(d.date)}</th><td>{d.booked}</td><td>{d.delivered}</td><td>{d.cancelled}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
