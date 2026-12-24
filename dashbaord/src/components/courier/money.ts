/** Whole taka with lakh grouping, minus sign in front: ৳1,24,300 / -৳1,200. The API sends 2 decimals; staff read it rounded (Q8). */
export const takaRounded = (value: number | null | undefined): string => {
  const n = Math.round(Number(value) || 0);
  return `${n < 0 ? "-" : ""}৳${Math.abs(n).toLocaleString("en-IN")}`;
};
