import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { courierStatusOf, SHIPMENT_STATUSES } from "./shipmentMeta";

// The backend's own test (steadfastStatusDrift.test.js) checks mapStatus against this same file,
// so a change to either side's table fails a test.
const table = JSON.parse(
  readFileSync(resolve(__dirname, "../../../../backend/tests/fixtures/courier-status-table.json"), "utf8"),
) as { source: string; statuses: Record<string, string> };

describe("courierStatusOf against the backend status table", () => {
  it("reads the shared fixture", () => {
    expect(table.source).toBe("steadfastStatus.mapStatus");
    expect(Object.keys(table.statuses)).toContain("unknown");
  });

  it.each(Object.entries(table.statuses))("%s maps to %s", (word, status) => {
    expect(courierStatusOf(word)).toBe(status);
  });

  it("our own status words pass through", () => {
    for (const s of SHIPMENT_STATUSES) expect(courierStatusOf(s)).toBe(s);
  });

  it("anything else is an exception", () => {
    expect(courierStatusOf("nonsense")).toBe("exception");
    expect(courierStatusOf(null)).toBe("exception");
  });
});
