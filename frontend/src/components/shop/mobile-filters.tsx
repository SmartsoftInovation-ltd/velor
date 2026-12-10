"use client";

import { useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { Drawer } from "@/components/ui/drawer";
import { CloseIcon } from "@/components/ui/icons";

/**
 * Wraps the sidebar in a drawer below lg. The filters themselves stay server
 * components — this only owns the open/closed state and renders them through
 * `children`, so none of the filter markup ships to the browser.
 */
export function MobileFilters({
  activeCount,
  children,
}: {
  activeCount: number;
  children: ReactNode;
}) {
  const pathname = usePathname();
  // Open only on the route it was opened on, so leaving the page closes it
  const [openedOn, setOpenedOn] = useState<string | null>(null);
  const open = openedOn === pathname;
  const close = () => setOpenedOn(null);

  return (
    <div className="lg:hidden filter-popup:lg:block">
      <button
        type="button"
        onClick={() => setOpenedOn(pathname)}
        aria-haspopup="dialog"
        className="flex h-10 items-center gap-2 rounded-md border border-border-default bg-bg-surface px-4 text-small font-medium text-text-primary shadow-xs transition-colors duration-150 hover:border-border-strong hover:bg-bg-hover"
      >
        Filters
        {activeCount ? (
          <span className="flex size-5 items-center justify-center rounded-full bg-brand-500 text-micro font-semibold text-on-brand">
            {activeCount}
          </span>
        ) : null}
      </button>

      {open ? (
        <Drawer label="Filters" onClose={close} side="left" size="narrow" tone="elevated">
          <div className="flex items-center justify-between border-b border-border-subtle px-4 py-3">
            <h2 className="text-body font-semibold text-text-primary">Filters</h2>
            <button
              type="button"
              onClick={close}
              aria-label="Close filters"
              className="flex size-10 items-center justify-center rounded-full text-text-secondary transition-colors duration-150 hover:bg-bg-hover hover:text-text-primary"
            >
              <CloseIcon className="size-5" />
            </button>
          </div>
          {/* Every control inside is a link. A filter only changes the query
              string, so the page (and this drawer) stays mounted: picking one
              closes the drawer to show the narrowed grid. */}
          <div
            onClick={(event) => {
              if ((event.target as HTMLElement).closest("a")) close();
            }}
            className="flex-1 overflow-y-auto overscroll-contain p-4"
          >
            {children}
          </div>
        </Drawer>
      ) : null}
    </div>
  );
}
