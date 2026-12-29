import { PaletteIcon } from "@/components/ui/icons-filter";
import { ShopLink } from "@/components/shop/shop-link";
import { buildShopHref, toggleValue } from "@/lib/catalog/query-params";
import type { ColorOption, ShopQuery } from "@/lib/catalog/types";
import { cn } from "@/lib/cn";
import { FilterSection } from "./filter-section";

export function ColorFilter({ query, colors }: { query: ShopQuery; colors: ColorOption[] }) {
  const selected = query.colors ?? [];

  return (
    <FilterSection title="Colour" icon={<PaletteIcon />}>
      <ul className="flex flex-wrap gap-2">
        {colors.map((color) => {
          const checked = selected.includes(color.id);
          return (
            <li key={color.id}>
              <ShopLink
                href={buildShopHref(query, {
                  colors: toggleValue(query.colors, color.id),
                })}
                title={color.name}
                aria-label={color.name}
                aria-pressed={checked}
                className={cn(
                  "flex size-10 items-center justify-center rounded-full border transition-[border-color,box-shadow] duration-150",
                  checked
                    ? "border-brand-500 shadow-[0_0_0_2px_var(--color-brand-100)]"
                    : "border-border-default hover:border-border-strong",
                )}
              >
                <span
                  aria-hidden="true"
                  className="size-6 rounded-full border border-black/10"
                  style={{ backgroundColor: color.swatch }}
                />
              </ShopLink>
            </li>
          );
        })}
      </ul>
    </FilterSection>
  );
}
