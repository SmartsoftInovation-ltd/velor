import { socialLinksOf } from "@/components/info/social-icons";
import { cn } from "@/lib/cn";
import type { Store } from "@/lib/store-api";
import { Logo } from "./logo";

const DEFAULT_TAGLINE = "Discover quality products with convenience. Shop confidently with us.";

/**
 * Logo and name, with the slogan from Site Information under them, then the
 * store's social pages (Site Information too). No links set, no icon row.
 */
export function FooterBrand({ store, className }: { store: Store | null; className?: string }) {
  const links = socialLinksOf(store, { messenger: true });

  return (
    <div className={cn("max-w-xs space-y-4", className)}>
      <Logo onDark />

      <p className="text-small text-white/90">{store?.slogan?.trim() || DEFAULT_TAGLINE}</p>

      {links.length > 0 && (
        <ul aria-label="Follow us" className="flex flex-wrap gap-2 pt-1">
          {links.map(({ id, label, href, Icon }) => (
            <li key={id}>
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={label}
                title={label}
                className="flex size-9 items-center justify-center rounded-full border border-white/15 text-white/90 transition-colors duration-150 hover:border-brand-500 hover:bg-brand-500 hover:text-on-brand"
              >
                <Icon className="size-4" />
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
