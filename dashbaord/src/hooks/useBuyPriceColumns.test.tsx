import { describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { useBuyPriceColumns } from "./useBuyPriceColumns";

let canSeeBuyPrice = false;
vi.mock("../context/AuthContext", () => ({ useAuth: () => ({ canSeeBuyPrice }) }));

const DEFS = [
  { key: "name", label: "Name" },
  { key: "buyRate", label: "Buy Rate" },
  { key: "qty", label: "Qty" },
] as const;
type Key = (typeof DEFS)[number]["key"];
const PREFS: Record<Key, boolean> = { name: true, buyRate: true, qty: false };
const BUY: readonly Key[] = ["buyRate"];

describe("useBuyPriceColumns", () => {
  it("hides the buy price columns and drops them from the settings list", () => {
    canSeeBuyPrice = false;
    const { result } = renderHook(() => useBuyPriceColumns(PREFS, DEFS, BUY));

    expect(result.current.visible).toEqual({ name: true, buyRate: false, qty: false });
    expect(result.current.columnDefs.map((d) => d.key)).toEqual(["name", "qty"]);
    expect(result.current.canSeeBuyPrice).toBe(false);
  });

  it("keeps the user's own choices when the buy price is allowed", () => {
    canSeeBuyPrice = true;
    const { result } = renderHook(() => useBuyPriceColumns(PREFS, DEFS, BUY));

    expect(result.current.visible).toBe(PREFS);
    expect(result.current.columnDefs).toBe(DEFS);
  });
});
