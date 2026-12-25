import { describe, expect, it } from "vitest";
import { CHART_BG, SERIES_COLORS } from "./DailyChart";

const channel = (v: number) => {
  const c = v / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const luminance = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
};
/** WCAG contrast ratio of two #rrggbb colours */
const contrastRatio = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

describe("DailyChart colours", () => {
  it.each(["light", "dark"] as const)("every series has at least 3:1 against the %s chart background", (theme) => {
    expect(SERIES_COLORS[theme]).toHaveLength(3);
    for (const color of SERIES_COLORS[theme]) {
      expect(contrastRatio(color, CHART_BG[theme])).toBeGreaterThanOrEqual(3);
    }
  });

  it("measures black on white as 21:1", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 5);
  });
});
