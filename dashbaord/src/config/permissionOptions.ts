// The "Additional Options" switches on the user and role permission pages.
// Stored by `value`, so a value must never change once saved; `label` is only
// what the page shows and can be reworded freely.
export const BUY_PRICE_OPTION = "Allow to Buy price";

export interface PermissionOption {
  value: string;
  label: string;
  description: string;
}

export const PERMISSION_OPTIONS: PermissionOption[] = [
  {
    value: BUY_PRICE_OPTION,
    label: "Allow to Purchase Price",
    description: "See purchase price on product, variant, purchase, sales and stock lists, reports and prints.",
  },
];
