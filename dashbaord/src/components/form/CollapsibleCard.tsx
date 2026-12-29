import { useEffect, useId, useState, type ReactNode } from "react";
import { FaChevronDown } from "react-icons/fa";

/**
 * A form section card whose body stays folded until its header is clicked.
 * `forceOpen` unfolds it, e.g. when a field inside has a validation error,
 * so an error is never hidden in a closed section. `openSignal` does the same
 * each time it changes to a new non-zero value, so a section the seller folded
 * again still opens on the next failed submit.
 */
export default function CollapsibleCard({
  icon,
  title,
  children,
  className = "",
  defaultOpen = false,
  forceOpen = false,
  openSignal = 0,
}: {
  icon: ReactNode;
  title: ReactNode;
  children: ReactNode;
  className?: string;
  defaultOpen?: boolean;
  forceOpen?: boolean;
  openSignal?: number;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const bodyId = useId();

  useEffect(() => {
    if (forceOpen) setOpen(true);
  }, [forceOpen]);

  useEffect(() => {
    if (openSignal) setOpen(true);
  }, [openSignal]);

  return (
    <div className={`bg-white dark:bg-gray-900 rounded-2xl border border-gray-100 dark:border-gray-800 shadow-theme-sm overflow-hidden ${className}`}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-controls={bodyId}
        className={`flex w-full items-center gap-3 px-4 py-4 sm:px-6 text-left bg-gray-50/50 dark:bg-gray-800/30 transition-colors hover:bg-gray-100/60 dark:hover:bg-gray-800/50 ${open ? "border-b border-gray-100 dark:border-gray-800" : ""}`}
      >
        <span className="flex shrink-0 items-center justify-center size-8 rounded-xl bg-accent-50 dark:bg-accent-500/10 text-accent-500">{icon}</span>
        <span className="min-w-0 flex-1 break-words text-sm font-bold text-gray-700 dark:text-gray-200 uppercase tracking-wider">{title}</span>
        <FaChevronDown className={`size-3.5 text-gray-400 transition-transform duration-200 ${open ? "rotate-180" : ""}`} aria-hidden="true" />
      </button>
      <div id={bodyId} hidden={!open} className="p-4 sm:p-6">
        {children}
      </div>
    </div>
  );
}
