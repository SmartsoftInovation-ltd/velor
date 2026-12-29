import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { courierApi } from "../api";
import { ck } from "../queryKeys";
import { takaRounded } from "../money";
import type { ChargeQuote as Quote, QuoteInput } from "../types";

type Props = { input: QuoteInput | null };

const DEBOUNCE_MS = 500;
const NO_ZONE_TEXT = "Quote shows after you pick a zone. Pathao can also match the zone from the address.";

// The fee is a few taka with paisa (~৳12.50), so it keeps its decimals where the charge is whole taka
const feeText = (n: number) => `৳${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const percentText = (p: number) => `${Number((p * 100).toFixed(2))}%`;

export const quoteText = (q: Quote, codAmount: number | undefined): string => {
  const charge = `Delivery charge ${takaRounded(q.finalPrice ?? q.price)}`;
  const showCod = (codAmount ?? 0) > 0 && q.codEnabled && typeof q.codFeeEstimate === "number";
  if (!showCod) return charge;
  const pct = typeof q.codPercentage === "number" ? ` (${percentText(q.codPercentage)})` : "";
  return `${charge} · COD fee ~${feeText(q.codFeeEstimate as number)}${pct}`;
};

// The input settles for 500 ms before it is asked; typing a weight digit by digit costs one request
function useSettled(input: QuoteInput | null): QuoteInput | null {
  const key = input ? JSON.stringify(input) : null;
  const [settled, setSettled] = useState<{ key: string | null; input: QuoteInput | null }>({ key: null, input: null });
  useEffect(() => {
    if (key === null) {
      setSettled({ key: null, input: null });
      return;
    }
    const timer = setTimeout(() => setSettled({ key, input: JSON.parse(key) as QuoteInput }), DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [key]);
  return settled.key === key ? settled.input : null;
}

// Pathao's charge for this parcel. Advisory only: a failed quote never blocks booking.
const ChargeQuote = ({ input }: Props) => {
  const settled = useSettled(input);
  const query = useQuery({
    queryKey: settled ? ck.quote(settled) : ck.quote({} as QuoteInput),
    queryFn: () => courierApi.quote(settled as QuoteInput),
    enabled: settled !== null,
    staleTime: 10 * 60_000,
    retry: false,
  });

  let text: string;
  let tone = "text-gray-600 dark:text-gray-400";
  if (!input) text = NO_ZONE_TEXT;
  else if (!settled || query.isPending) text = "Getting the delivery charge…";
  else if (query.isError) {
    text = "Quote unavailable";
    tone = "text-gray-500 dark:text-gray-400";
  } else {
    text = quoteText(query.data, settled.codAmount);
    tone = "font-medium text-gray-900 tabular-nums dark:text-white/90";
  }

  return (
    <p role="status" aria-live="polite" className={`text-sm ${tone}`}>
      {text}
    </p>
  );
};

export default ChargeQuote;
