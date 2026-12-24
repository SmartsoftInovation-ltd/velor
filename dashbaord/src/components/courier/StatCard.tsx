import type { ReactNode } from "react";
import { Link } from "react-router";

const BOX = "rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-800 dark:bg-white/[0.03]";

type Props = {
  label: string;
  /** The figure; a node so a caller can colour it or swap in a message */
  children: ReactNode;
  hint?: string;
  /** Makes the whole card a link */
  to?: string;
};

/** One plain number card: a quiet label, a large figure, an optional line of context */
export default function StatCard({ label, children, hint, to }: Props) {
  const body = (
    <>
      <p className="text-xs font-medium text-gray-500 dark:text-gray-400">{label}</p>
      <p className="mt-1 break-words text-2xl font-semibold tabular-nums text-gray-900 dark:text-white/90">{children}</p>
      {hint ? <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">{hint}</p> : null}
    </>
  );
  return (
    <div role="group" aria-label={label} className={`${BOX} ${to ? "p-0" : ""}`}>
      {to ? (
        <Link
          to={to}
          className="block rounded-xl p-4 transition-colors hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-accent-500/30 dark:hover:bg-white/5"
        >
          {body}
        </Link>
      ) : body}
    </div>
  );
}
