import { useEffect, useMemo } from "react";

// Discount rules for the sale forms (Create Retail Sale, Create Wholesale and
// the two order forms that reuse them). The API enforces the same rules in
// enforceDiscountLimit / enforceSingleDiscount (sales.controller.js); see
// .claude/rules/profit-calculation.md, "Discount levels per invoice".
//
// A cart line's discount is either the product's or variant's own
// (catalogue: isDiscountReadOnly, frozen on the line at pick time) or typed by
// the seller (any other dis > 0).
//   - A catalogue line in the cart locks the Overall % and Less fields.
//   - Otherwise a seller line discount and Overall % exclude each other; Less
//     can go with either.
//   - The seller's limit caps seller line discounts + Overall + Less, as a % of
//     gross (Σ salesRate × qty). Catalogue discounts never count.

export interface SaleDiscountRow {
  salesRate: number;
  qty: number;
  dis: number;
  disType: string;
  isDiscountReadOnly?: boolean;
}

export interface SaleDiscountInput {
  rows: SaleDiscountRow[];
  /** Overall (invoice) discount %, as typed. */
  discount: string | number;
  lessTaka: string | number;
  /** max(seller discountLimit, customer regular %); 0 = no limit. */
  allowedDiscount: number;
}

const num = (v: unknown) => {
  const n = parseFloat(String(v ?? ""));
  return Number.isFinite(n) ? n : 0;
};

// Ceilings round down to 2 dp so a capped value can never tip the rounded
// effective % over the limit. The epsilon keeps 10.000000001 → 10, not 9.99.
const floor2 = (n: number) => Math.max(0, Math.floor(n * 100 + 1e-6) / 100);
const round2 = (n: number) => Math.round(n * 100) / 100;

const lineGross = (r: SaleDiscountRow) => num(r.salesRate) * num(r.qty);

/** The line's own discount in taka, catalogue or seller. */
export const lineDiscountTaka = (r: SaleDiscountRow) =>
  r.disType === "amount"
    ? num(r.dis) * num(r.qty)
    : (lineGross(r) * num(r.dis)) / 100;

export const isSellerLine = (r: SaleDiscountRow) =>
  !r.isDiscountReadOnly && num(r.dis) > 0;

const sellerTaka = (r: SaleDiscountRow) => (isSellerLine(r) ? lineDiscountTaka(r) : 0);

export function computeSaleDiscount({ rows, discount, lessTaka, allowedDiscount }: SaleDiscountInput) {
  const overallPercent = num(discount);
  const less = num(lessTaka);

  let gross = 0;
  let net = 0;
  let lineDiscount = 0;
  let sellerItemTaka = 0;
  for (const r of rows) {
    const own = lineDiscountTaka(r);
    gross += lineGross(r);
    net += lineGross(r) - own;
    lineDiscount += own;
    sellerItemTaka += sellerTaka(r);
  }

  const hasCatalogueDiscount = rows.some((r) => r.isDiscountReadOnly);
  const hasSellerItemDiscount = rows.some(isSellerLine);

  // Overall % is a share of the lines after their own discounts, as on the API.
  const overallTaka = (net * overallPercent) / 100;

  const discountLocked = hasCatalogueDiscount || hasSellerItemDiscount;
  const lessTakaLocked = hasCatalogueDiscount;
  // Catalogue lines are read-only regardless; this locks the seller's lines.
  const lineDiscountLocked = !hasCatalogueDiscount && overallPercent > 0;

  const effectiveDiscountPercent =
    gross > 0 ? round2(((sellerItemTaka + overallTaka + less) / gross) * 100) : 0;
  const isDiscountLimitExceeded =
    allowedDiscount > 0 && effectiveDiscountPercent > allowedDiscount;

  // Everything the bill takes off, catalogue included. Display only.
  const discountAmount = round2(lineDiscount + overallTaka + less);

  // The most taka the seller may give in all.
  const limitTaka = (allowedDiscount * gross) / 100;

  // Ceiling for the Overall % input given the line discounts and Less.
  const discountCeiling = (() => {
    if (allowedDiscount <= 0) return 100;
    if (net <= 0) return allowedDiscount;
    return Math.min(100, floor2(((limitTaka - sellerItemTaka - less) / net) * 100));
  })();

  // Ceiling for the Less input given the line discounts and Overall %.
  const lessTakaCeiling =
    allowedDiscount > 0 ? floor2(limitTaka - sellerItemTaka - overallTaka) : Infinity;

  // Ceiling for one seller line's DIS., in its own type (% or ৳ per unit),
  // given every other seller line, Overall % and Less.
  const lineDiscountCeiling = (row: SaleDiscountRow) => {
    if (allowedDiscount <= 0) return Infinity;
    const headroom = limitTaka - (sellerItemTaka - sellerTaka(row)) - overallTaka - less;
    if (row.disType === "amount") {
      return num(row.qty) > 0 ? floor2(headroom / num(row.qty)) : Infinity;
    }
    return lineGross(row) > 0 ? Math.min(100, floor2((headroom / lineGross(row)) * 100)) : Infinity;
  };

  return {
    hasCatalogueDiscount,
    hasSellerItemDiscount,
    discountLocked,
    lessTakaLocked,
    lineDiscountLocked,
    grossTotal: gross,
    sellerItemTaka,
    overallTaka,
    discountAmount,
    effectiveDiscountPercent,
    isDiscountLimitExceeded,
    discountCeiling,
    lessTakaCeiling,
    lineDiscountCeiling,
  };
}

// Clamp a typed value to [0, ceiling]. Returns the raw text while it is in
// range so a half-typed "1." or "0.0" survives; "" stays "".
export const clampTyped = (raw: string, ceiling: number): string | null => {
  if (raw === "") return "";
  const n = parseFloat(raw);
  if (isNaN(n)) return null;
  if (n < 0) return "0";
  if (n > ceiling) return String(ceiling);
  return raw;
};

const isSet = (v: string | number) => String(v ?? "") !== "";

export function useSaleDiscount(
  input: SaleDiscountInput & {
    setDiscount: (v: string) => void;
    setLessTaka: (v: string) => void;
  },
) {
  const { rows, discount, lessTaka, allowedDiscount, setDiscount, setLessTaka } = input;
  const result = useMemo(
    () => computeSaleDiscount({ rows, discount, lessTaka, allowedDiscount }),
    [rows, discount, lessTaka, allowedDiscount],
  );
  const { hasCatalogueDiscount, hasSellerItemDiscount } = result;

  // A field that becomes locked is cleared too, so a value set earlier (e.g. a
  // customer's regular discount) can't stay behind the locked field and be
  // saved on top. A catalogue line clears Overall % and Less; a seller line
  // discount clears Overall % only. The API rejects either combination.
  useEffect(() => {
    if (hasCatalogueDiscount) {
      if (isSet(discount)) setDiscount("");
      if (isSet(lessTaka)) setLessTaka("");
    } else if (hasSellerItemDiscount && isSet(discount)) {
      setDiscount("");
    }
  }, [hasCatalogueDiscount, hasSellerItemDiscount, discount, lessTaka, setDiscount, setLessTaka]);

  return result;
}
