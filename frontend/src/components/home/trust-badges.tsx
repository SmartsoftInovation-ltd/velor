import {
  HeadsetIcon,
  ReturnIcon,
  ShieldCheckIcon,
  TruckIcon,
} from "@/components/ui/icons";
import { TRUST_BADGES, type TrustBadge } from "@/lib/trust-badges";

const ICONS: Record<TrustBadge["icon"], typeof TruckIcon> = {
  truck: TruckIcon,
  headset: HeadsetIcon,
  shield: ShieldCheckIcon,
  return: ReturnIcon,
};

export function TrustBadges() {
  return (
    <section className="border-b border-border-subtle bg-bg-surface">
      {/* A phone gets a 2×2 grid of small cards, icon above the words, instead
          of a tall list; from lg the four sit in one divided row. */}
      <ul className="container grid grid-cols-2 gap-3 py-6 sm:gap-x-8 sm:gap-y-6 sm:py-8 lg:grid-cols-4">
        {TRUST_BADGES.map((badge) => {
          const Icon = ICONS[badge.icon];
          return (
            <li
              key={badge.id}
              className="group flex flex-col items-start gap-3 rounded-xl border border-border-subtle bg-bg-canvas p-3.5 transition-[border-color,box-shadow] duration-200 hover:border-brand-500/40 hover:shadow-sm sm:flex-row sm:items-center sm:gap-4 sm:rounded-none sm:border-0 sm:bg-transparent sm:p-0 sm:hover:shadow-none lg:border-l lg:border-border-subtle lg:pl-6 lg:first:border-l-0 lg:first:pl-0"
            >
              <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-brand-100 text-text-brand transition-transform duration-300 ease-[var(--ease-hover)] group-hover:scale-105 sm:size-12 sm:rounded-full">
                <Icon className="size-5 sm:size-6" />
              </span>
              <div className="min-w-0 space-y-0.5">
                <p className="text-small font-semibold text-text-primary sm:text-body">
                  {badge.title}
                </p>
                <p className="text-caption text-text-secondary sm:text-small">
                  {badge.description}
                </p>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
