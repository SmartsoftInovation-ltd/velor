import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowRightIcon } from "@/components/ui/icons";

/**
 * `eyebrow` renders a small brand-tinted chip above the title. Pass `icon`
 * with it — the chip is a label, and the icon is what makes it scannable at a
 * glance next to the other section headings on the page.
 */
export function SectionHeading({
  title,
  description,
  eyebrow,
  icon,
  viewAllHref,
  action,
  tone = "brand",
}: {
  title: string;
  description?: string;
  eyebrow?: string;
  icon?: ReactNode;
  viewAllHref?: string;
  /** Replaces the View All link — for a countdown or any other control. */
  action?: ReactNode;
  /** "accent" paints the chip and bar in the store's secondary color (offer sections) */
  tone?: "brand" | "accent";
}) {
  const accent = tone === "accent";
  return (
    // A View all link stays beside the title at every width; a wider control
    // (the countdown) may still drop below it on a phone.
    <div className={`mb-6 flex items-end justify-between gap-3 sm:mb-8 sm:gap-4 ${action ? "flex-wrap" : ""}`}>
      <div className="min-w-0 space-y-2">
        {eyebrow ? (
          <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-caption font-semibold tracking-wide uppercase ${accent ? "bg-accent-50 text-text-accent" : "bg-brand-50 text-text-brand"} [&>svg]:size-4`}>
            {icon}
            {eyebrow}
          </span>
        ) : null}

        <h2 className="flex items-center gap-2.5 text-h3 font-semibold tracking-tight text-text-primary sm:text-h2">
          {/* The rule is a short brand bar, not a full underline — it marks the
              heading's start without competing with the title itself. */}
          <span
            aria-hidden="true"
            className={`h-6 w-1 shrink-0 rounded-full sm:h-7 ${accent ? "bg-accent-500" : "bg-brand-500"}`}
          />
          {title}
        </h2>

        {/* pl-[26px] lines the copy up with the title, past the brand bar and
            its gap. */}
        {description ? (
          <p className="max-w-md pl-[26px] text-small text-text-secondary">
            {description}
          </p>
        ) : null}
      </div>

      {action ??
        (viewAllHref ? (
          <Link
            href={viewAllHref}
            className="group inline-flex shrink-0 items-center gap-1 self-center rounded-full sm:self-end border border-border-default bg-bg-surface px-3 py-1.5 text-small font-medium whitespace-nowrap text-text-secondary shadow-xs transition-colors hover:border-border-strong hover:bg-bg-hover hover:text-text-primary sm:gap-1.5 sm:px-4 sm:py-2"
          >
            View all
            <ArrowRightIcon className="size-4 transition-transform duration-200 ease-out group-hover:translate-x-0.5" />
          </Link>
        ) : null)}
    </div>
  );
}
