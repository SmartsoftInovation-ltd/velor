/**
 * A price as the shop shows it: the taka sign, a small gap, then the amount
 * with thousands separators ("৳ 1,645"). The gap is a non-breaking space, so
 * the sign never wraps away from its number. One locale on server and browser
 * keeps the markup identical on both.
 */
export const taka = (amount: number) => `৳ ${amount.toLocaleString("en-US")}`;
