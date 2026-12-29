import { describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import {
  clampTyped,
  computeSaleDiscount,
  useSaleDiscount,
  type SaleDiscountRow,
} from "./useSaleDiscount";

// One 10,000 taka line, no discount, unless a test says otherwise.
const line = (over: Partial<SaleDiscountRow> = {}): SaleDiscountRow => ({
  salesRate: 1000,
  qty: 10,
  dis: 0,
  disType: "percent",
  ...over,
});
const catalogue = (over: Partial<SaleDiscountRow> = {}) =>
  line({ dis: 20, isDiscountReadOnly: true, ...over });

const run = (rows: SaleDiscountRow[], discount = "", lessTaka = "", allowedDiscount = 10) =>
  computeSaleDiscount({ rows, discount, lessTaka, allowedDiscount });

describe("computeSaleDiscount: locks", () => {
  it("leaves everything open with no discount", () => {
    const r = run([line()]);
    expect([r.discountLocked, r.lessTakaLocked, r.lineDiscountLocked]).toEqual([false, false, false]);
  });

  it("locks Overall % and Less when a catalogue line is in the cart, not the seller's lines", () => {
    const r = run([catalogue(), line()]);
    expect([r.discountLocked, r.lessTakaLocked, r.lineDiscountLocked]).toEqual([true, true, false]);
  });

  it("locks only Overall % when a seller line has a discount", () => {
    const r = run([line({ dis: 5 })], "", "100");
    expect([r.discountLocked, r.lessTakaLocked, r.lineDiscountLocked]).toEqual([true, false, false]);
  });

  it("locks the seller's lines when Overall % is set, and leaves Less open", () => {
    const r = run([line()], "5", "100");
    expect([r.discountLocked, r.lessTakaLocked, r.lineDiscountLocked]).toEqual([false, false, true]);
  });

  it("leaves everything open with only Less", () => {
    const r = run([line()], "", "300");
    expect([r.discountLocked, r.lessTakaLocked, r.lineDiscountLocked]).toEqual([false, false, false]);
  });
});

describe("computeSaleDiscount: limit", () => {
  it("allows item 6% + Less 400 on a 10,000 bill at a 10% limit", () => {
    const r = run([line({ dis: 6 })], "", "400");
    expect(r.effectiveDiscountPercent).toBe(10);
    expect(r.isDiscountLimitExceeded).toBe(false);
  });

  it("rejects item 6% + Less 500", () => {
    const r = run([line({ dis: 6 })], "", "500");
    expect(r.effectiveDiscountPercent).toBe(11);
    expect(r.isDiscountLimitExceeded).toBe(true);
  });

  it("rejects Overall 8% + Less 300", () => {
    expect(run([line()], "8", "300").isDiscountLimitExceeded).toBe(true);
  });

  it("counts an amount-type seller discount per unit", () => {
    // 150 off each of 10 units = 1,500 = 15%.
    const r = run([line({ dis: 150, disType: "amount" })]);
    expect(r.sellerItemTaka).toBe(1500);
    expect(r.isDiscountLimitExceeded).toBe(true);
  });

  it("never counts a catalogue discount, but measures against its gross", () => {
    // 20% catalogue on one line, 5% seller on the other: 500 / 20,000 = 2.5%.
    const r = run([catalogue(), line({ dis: 5 })]);
    expect(r.sellerItemTaka).toBe(500);
    expect(r.effectiveDiscountPercent).toBe(2.5);
    expect(r.isDiscountLimitExceeded).toBe(false);
  });

  it("takes Overall % on the net after line discounts", () => {
    // 10,000 less 100 × 10 off the line = 9,000; 5% of that = 450.
    expect(run([line({ dis: 100, disType: "amount" })], "5").overallTaka).toBe(450);
  });

  it("has no limit at 0", () => {
    const r = run([line({ dis: 50 })], "", "", 0);
    expect(r.isDiscountLimitExceeded).toBe(false);
    expect(r.discountCeiling).toBe(100);
    expect(r.lessTakaCeiling).toBe(Infinity);
    expect(r.lineDiscountCeiling(line())).toBe(Infinity);
  });
});

describe("computeSaleDiscount: ceilings", () => {
  it("caps Overall % at the headroom left by Less", () => {
    // Limit 1,000 taka, Less 400 → 600 of 10,000 = 6%.
    expect(run([line()], "", "400").discountCeiling).toBe(6);
  });

  it("caps Less at the taka left by the seller's lines", () => {
    expect(run([line({ dis: 6 })]).lessTakaCeiling).toBe(400);
  });

  it("caps Less at the taka left by Overall %", () => {
    expect(run([line()], "7").lessTakaCeiling).toBe(300);
  });

  it("caps a seller line in its own type, net of the other lines and Less", () => {
    const a = line({ dis: 3 });
    const b = line();
    // Gross 20,000, limit 2,000; line a gives 300, Less 500 → 1,200 left for b.
    const r = run([a, b], "", "500");
    expect(r.lineDiscountCeiling(b)).toBe(12); // 1,200 of b's 10,000
    expect(r.lineDiscountCeiling({ ...b, disType: "amount" })).toBe(120); // per unit
  });

  it("lets a line keep its own share of the headroom when edited", () => {
    const a = line({ dis: 4 });
    const r = run([a]);
    // Limit 1,000, nothing else given: a may go to 10% (its own 400 is freed).
    expect(r.lineDiscountCeiling(a)).toBe(10);
    const b = line({ dis: 40, disType: "amount" });
    expect(run([b]).lineDiscountCeiling(b)).toBe(100); // ৳ per unit
  });

  it("ignores catalogue lines when working out a seller line's ceiling", () => {
    const r = run([catalogue(), line()]);
    // Gross 20,000 → limit 2,000 taka, all of it free: 20% of the 10,000 line.
    expect(r.lineDiscountCeiling(line())).toBe(20);
  });

  it("never goes below 0", () => {
    // A seller line already over the limit (qty raised after the discount):
    // 25% of 10,000 = 2,500 against a 2,000 limit on a 20,000 bill.
    const b = line();
    const r = run([line({ dis: 25 }), b]);
    expect(r.isDiscountLimitExceeded).toBe(true);
    expect(r.discountCeiling).toBe(0);
    expect(r.lessTakaCeiling).toBe(0);
    expect(r.lineDiscountCeiling(b)).toBe(0);
  });
});

describe("computeSaleDiscount: Discount Amount", () => {
  it("adds catalogue and seller line discounts, Overall % and Less", () => {
    // Catalogue 20% of 10,000 = 2,000; seller 50 × 10 = 500; Less 250.
    const r = run([catalogue(), line({ dis: 50, disType: "amount" })], "", "250", 0);
    expect(r.discountAmount).toBe(2750);
  });

  it("includes Overall % on the net", () => {
    expect(run([line()], "5", "100", 0).discountAmount).toBe(600);
  });

  it("rounds to 2 decimals", () => {
    expect(run([line({ salesRate: 333.33, qty: 1 })], "3.33", "", 0).discountAmount).toBe(11.1);
  });
});

describe("clampTyped", () => {
  it("keeps half-typed input in range, caps above, floors at 0", () => {
    expect(clampTyped("", 5)).toBe("");
    expect(clampTyped("1.", 5)).toBe("1.");
    expect(clampTyped("7", 5)).toBe("5");
    expect(clampTyped("-2", 5)).toBe("0");
    expect(clampTyped("abc", 5)).toBeNull();
  });
});

describe("useSaleDiscount: clearing locked fields", () => {
  const mount = (rows: SaleDiscountRow[], discount: string, lessTaka: string) => {
    const setDiscount = vi.fn();
    const setLessTaka = vi.fn();
    renderHook(() =>
      useSaleDiscount({ rows, discount, lessTaka, allowedDiscount: 10, setDiscount, setLessTaka }),
    );
    return { setDiscount, setLessTaka };
  };

  it("clears Overall % and Less when a catalogue line is added", () => {
    const { setDiscount, setLessTaka } = mount([catalogue()], "5", "100");
    expect(setDiscount).toHaveBeenCalledWith("");
    expect(setLessTaka).toHaveBeenCalledWith("");
  });

  it("clears only Overall % when a seller line has a discount", () => {
    const { setDiscount, setLessTaka } = mount([line({ dis: 5 })], "5", "100");
    expect(setDiscount).toHaveBeenCalledWith("");
    expect(setLessTaka).not.toHaveBeenCalled();
  });

  it("keeps Overall % and Less together", () => {
    const { setDiscount, setLessTaka } = mount([line()], "5", "100");
    expect(setDiscount).not.toHaveBeenCalled();
    expect(setLessTaka).not.toHaveBeenCalled();
  });
});
