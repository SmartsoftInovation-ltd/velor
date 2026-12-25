/** Whole taka with lakh grouping, minus sign in front: ৳1,24,300 / -৳1,200. The API sends 2 decimals; staff read it rounded (Q8).
 *  A figure that is not a number shows "—", never ৳0. (The older `taka` in orderMeta uses western grouping.) */
export const takaRounded = (value: number | null | undefined): string => {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";
  const n = Math.round(value);
  return `${n < 0 ? "-" : ""}৳${Math.abs(n).toLocaleString("en-IN")}`;
};

/** takaRounded for JSX: a missing figure reads "not available" to a screen reader */
export const Taka = ({ value }: { value: number | null | undefined }) =>
  typeof value === "number" && Number.isFinite(value) ? <>{takaRounded(value)}</> : (
    <><span aria-hidden="true">—</span><span className="sr-only">not available</span></>
  );

/** The caption for COD that outstanding leaves out (migrated parcels finished before payout tracking); null when there is none */
export const unreconciledText = (value: number | null | undefined): string | null =>
  typeof value === "number" && Number.isFinite(value) && Math.round(value) > 0
    ? `${takaRounded(value)} from parcels delivered before payout tracking started.`
    : null;
