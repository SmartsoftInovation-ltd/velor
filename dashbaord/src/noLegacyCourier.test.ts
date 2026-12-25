import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });

// The legacy Steadfast, merchant and return screens are gone, and the backend
// answers 410 on /merchant/* and /courier-return/*: nothing may name or call them.
const LEGACY = /CourierForm|CourierUpdate|CourierMerchant|CourierReturnList|CourierReturnTable|tables\/CourierTable\/CourierTable"|\/merchant\/|courier-return\//;

describe("legacy courier code", () => {
  it("is gone from src", () => {
    const here = join(process.cwd(), "src");
    const hits = walk(here)
      .filter((f) => /\.(ts|tsx)$/.test(f) && !f.endsWith("noLegacyCourier.test.ts"))
      .filter((f) => LEGACY.test(readFileSync(f, "utf8")))
      .map((f) => f.slice(here.length + 1));
    expect(hits).toEqual([]);
  });
});
