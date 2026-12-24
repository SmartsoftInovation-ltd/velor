import { describe, expect, it } from "vitest";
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
