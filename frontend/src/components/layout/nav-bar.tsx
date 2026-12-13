import { cn } from "@/lib/cn";
import type { MenuCategory } from "@/lib/shop-categories";
import { PrimaryNav } from "./primary-nav";

/**
 * The catalogue row under the header. `tone` picks the band behind it, and the
 * nav's own colours follow from `data-nav-tone` — see globals.css. Compare the
 * four at /design-system/nav-tones.
 */
export type NavTone = "surface" | "sunken" | "brand" | "inverse";

const BANDS: Record<NavTone, string> = {
  surface: "border-t border-border-subtle bg-bg-surface",
  sunken: "border-t border-border-subtle bg-bg-sunken",
  brand: "bg-brand-500",
  inverse: "bg-bg-inverse",
};

export function NavBar({
  tone = "surface",
  categories,
  className,
}: {
  tone?: NavTone;
  /** For the Categories dropdown; left out, the nav has none */
  categories?: MenuCategory[];
  className?: string;
}) {
  return (
    <div data-nav-tone={tone} className={cn(BANDS[tone], className)}>
      <div className="container flex h-14 items-center gap-4">
        {/* The nav scrolls rather than wraps when the viewport can't hold every
            pill — a second row would double the band's height. py-1 keeps the
            active pill's shadow inside the scroll box instead of clipped. */}
        <PrimaryNav categories={categories} className="min-w-0 flex-1 overflow-x-auto py-1 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" />
      </div>
    </div>
  );
}
