"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Drawer, useDrawerClose } from "@/components/ui/drawer";
import { DrawerCloseButton } from "@/components/ui/drawer-close-button";
import { SlidersIcon } from "@/components/ui/icons-section";

/**
 * Wraps the sidebar in a drawer below lg. The filters themselves stay server
 * components — this only owns the open/closed state and renders them through
 * `children`, so none of the filter markup ships to the browser.
 */
export function MobileFilters({
  activeCount,
  resultCount,
  children,
}: {
  activeCount: number;
  /** Products matching the current filters, for the drawer's Show button */
  resultCount: number;
  children: ReactNode;
}) {
  const pathname = usePathname();
  // Open only on the route it was opened on, so leaving the page closes it
  const [openedOn, setOpenedOn] = useState<string | null>(null);
  const open = openedOn === pathname;
  const close = () => setOpenedOn(null);

  return (
    <div className="shrink-0 lg:hidden filter-popup:lg:block">
      <button
        type="button"
        onClick={() => setOpenedOn(pathname)}
        aria-haspopup="dialog"
        aria-label={activeCount ? `Filters, ${activeCount} applied` : "Filters"}
        className="flex h-10 items-center gap-2 rounded-md border border-border-default bg-bg-surface px-3 text-small font-medium text-text-primary shadow-xs transition-colors duration-150 hover:border-border-strong hover:bg-bg-hover sm:px-4"
      >
        <SlidersIcon className="size-4 shrink-0 text-text-secondary" />
        {/* The icon carries it on the smallest phones, where the row is tight */}
        <span className="max-[399px]:hidden">Filters</span>
        {activeCount ? (
          <span className="flex size-5 items-center justify-center rounded-full bg-brand-500 text-micro font-semibold text-on-brand">
            {activeCount}
          </span>
        ) : null}
      </button>

      {open ? (
        <Drawer label="Filters" onClose={close} side="left" size="narrow" tone="elevated">
          <FiltersPanel activeCount={activeCount} resultCount={resultCount}>
            {children}
          </FiltersPanel>
        </Drawer>
      ) : null}
    </div>
  );
}

/** The drawer's contents. Inside the Drawer, so every control can slide it out. */
function FiltersPanel({
  activeCount,
  resultCount,
  children,
}: {
  activeCount: number;
  resultCount: number;
  children: ReactNode;
}) {
  const close = useDrawerClose();

  return (
    <>
      <div className="flex items-center justify-between gap-3 border-b border-border-subtle px-5 py-3">
        <p className="flex items-center gap-2.5 text-h3 font-semibold text-text-primary">
          <span className="flex size-9 items-center justify-center rounded-lg bg-brand-500 text-on-brand [&>svg]:size-[18px]" aria-hidden="true">
            <SlidersIcon />
          </span>
          Filters
          {activeCount ? (
            <span className="rounded-full bg-brand-100 px-2 py-0.5 text-caption font-semibold text-text-brand">
              {activeCount}
            </span>
          ) : null}
        </p>
        <DrawerCloseButton label="Close filters" />
      </div>

      {/* Every control inside is a link. A filter only changes the query
          string, so the page (and this drawer) stays mounted: picking one
          slides the drawer out to show the narrowed grid. */}
      <div
        onClick={(event) => {
          if ((event.target as HTMLElement).closest("a")) close();
        }}
        className="drawer-stagger-deep flex-1 overflow-y-auto overscroll-contain px-5 py-4"
      >
        {children}
      </div>

      <div className="grid grid-cols-2 gap-2 border-t border-border-subtle p-4">
        <Link
          href="/shop"
          onClick={close}
          className="flex h-11 items-center justify-center rounded-xl border border-border-default text-small font-medium text-text-primary transition-colors duration-150 hover:bg-bg-hover"
        >
          Clear all
        </Link>
        <button
          type="button"
          onClick={close}
          className="flex h-11 items-center justify-center rounded-xl bg-brand-500 text-small font-medium text-on-brand shadow-brand transition-colors duration-150 hover:bg-brand-600"
        >
          Show {resultCount} {resultCount === 1 ? "result" : "results"}
        </button>
      </div>
    </>
  );
}
