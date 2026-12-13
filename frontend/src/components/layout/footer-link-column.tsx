import Link from "next/link";
import { MapPinIcon } from "@/components/ui/icons-footer";
import type { FooterLinkGroup } from "@/lib/footer-links";
import { cn } from "@/lib/cn";

export function FooterLinkColumn({
  group,
  inlineOnPhone = false,
  className,
}: {
  group: FooterLinkGroup;
  /** Lays the links out in one wrapping row below sm, for a short group */
  inlineOnPhone?: boolean;
  className?: string;
}) {
  return (
    <div className={cn("space-y-4 sm:space-y-5", className)}>
      {/* A short brand rule under each title ties the columns together */}
      <h3 className="relative pb-2.5 text-body font-medium text-white after:absolute after:bottom-0 after:left-0 after:h-0.5 after:w-8 after:rounded-full after:bg-brand-500">
        {group.title}
      </h3>
      <ul className={inlineOnPhone ? "flex flex-wrap items-center gap-x-5 gap-y-3 sm:block sm:space-y-3" : "space-y-3"}>
        {group.links.map((link) => (
          <li key={link.label}>
            {link.button ? (
              <Link
                href={link.href}
                className="inline-flex items-center gap-2 rounded-full bg-brand-500 px-5 py-2 text-small font-medium text-on-brand transition-opacity duration-150 hover:opacity-90"
              >
                <MapPinIcon className="size-4 shrink-0" />
                {link.label}
              </Link>
            ) : (
              <Link
                href={link.href}
                className="text-small text-white/90 transition-colors duration-150 hover:text-brand-500"
              >
                {link.label}
              </Link>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
