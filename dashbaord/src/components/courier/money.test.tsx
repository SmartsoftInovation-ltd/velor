import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { takaRounded } from "./money";

describe("takaRounded", () => {
  it("rounds, groups in lakhs and puts the minus first", () => {
    expect(takaRounded(124300.4)).toBe("৳1,24,300");
    expect(takaRounded(1060.75)).toBe("৳1,061");
    expect(takaRounded(-1200)).toBe("-৳1,200");
    expect(takaRounded(0)).toBe("৳0");
  });
  it("shows a dash, never ৳0, for a missing or non-numeric figure", () => {
    expect(takaRounded(null)).toBe("—");
    expect(takaRounded(undefined)).toBe("—");
    expect(takaRounded(NaN)).toBe("—");
  });
});

// One helper for courier money: takaRounded. orderMeta.taka stays for the order screens only.
describe("courier files use only takaRounded", () => {
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) return walk(full);
      return /\.tsx?$/.test(name) && !/\.test\./.test(name) ? [full] : [];
    });

  it("no courier component imports taka from orderMeta", () => {
    const root = join(__dirname);
    const offenders = walk(root).filter((f) => /import\s*\{[^}]*\btaka\b[^}]*\}\s*from\s*"[^"]*orderMeta"/.test(readFileSync(f, "utf8")));
    expect(offenders).toEqual([]);
  });
});
