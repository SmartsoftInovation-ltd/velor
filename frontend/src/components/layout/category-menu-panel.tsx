"use client";

import { useState } from "react";
import Link from "next/link";
import { AppImage } from "@/components/ui/app-image";
import { ArrowRightIcon, ChevronRightIcon } from "@/components/ui/icons";
import { GridIcon, TagIcon } from "@/components/ui/icons-nav";
import { cn } from "@/lib/cn";
import type { NavChild } from "@/lib/nav-links";

const ROW = "flex items-center gap-3 rounded-lg px-2 py-1.5 text-small transition-colors duration-150";

function Thumb({ item, size }: { item: NavChild; size: "sm" | "lg" }) {
  const box = size === "sm" ? "size-9 rounded-md" : "size-12 rounded-lg";
  return (
    <span className={cn("relative shrink-0 overflow-hidden bg-bg-sunken ring-1 ring-border-subtle", box)}>
      {item.image ? (
        <AppImage src={item.image} alt="" fill sizes={size === "sm" ? "36px" : "48px"} className="object-cover" />
      ) : (
        <GridIcon className="absolute inset-0 m-auto size-4 text-text-tertiary" />
      )}
    </span>
  );
}

/**
 * The dropdown's items, each with its photo. When any item has children the
 * panel grows a second column: hovering or focusing an item shows its
 * children there, under a header for the item. Each item's children sit right
 * after it in the DOM, so Tab walks into them before moving on; they are
 * placed against the panel (the nearest positioned box), which also keeps the
 * scrolling first column from clipping them.
 */
export function CategoryMenuPanel({ items, onPick }: { items: NavChild[]; onPick: () => void }) {
  const [active, setActive] = useState(0);
  const nested = items.some((item) => item.children?.length);

  return (
    <div className={cn("flex min-h-0 flex-col p-2", nested && "w-[15rem] border-r border-border-subtle")}>
      <p className="px-2 pt-1 pb-2 text-micro font-semibold tracking-wide text-text-tertiary uppercase">
        Shop by category
      </p>
      <ul className="min-h-0 space-y-0.5 overflow-y-auto overscroll-contain">
        {items.map((item, index) => {
          const open = nested && index === active;
          const count = item.children?.length ?? 0;
          return (
            <li key={item.href} onMouseEnter={() => setActive(index)} onFocus={() => setActive(index)}>
              <Link
                href={item.href}
                role="menuitem"
                onClick={onPick}
                className={cn(
                  ROW,
                  open ? "bg-brand-50 font-medium text-text-brand" : "text-text-secondary hover:bg-bg-hover hover:text-text-primary",
                )}
              >
                <Thumb item={item} size="sm" />
                <span className="min-w-0 flex-1 truncate">{item.label}</span>
                {count ? <ChevronRightIcon className="size-4 shrink-0 opacity-60" /> : null}
              </Link>

              {open ? <Children item={item} onPick={onPick} /> : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

// The second column: the active item's header, then its children
function Children({ item, onPick }: { item: NavChild; onPick: () => void }) {
  const children = item.children ?? [];
  return (
    <div className="absolute inset-y-0 right-0 left-[15rem] flex flex-col p-4">
      <div className="mb-3 flex items-center gap-3 border-b border-border-subtle pb-3">
        <Thumb item={item} size="lg" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-body font-semibold text-text-primary">{item.label}</p>
          <p className="text-caption text-text-tertiary">
            {children.length ? `${children.length} ${children.length === 1 ? "subcategory" : "subcategories"}` : "Everything in this category"}
          </p>
        </div>
        <Link
          href={item.href}
          role="menuitem"
          onClick={onPick}
          className="group inline-flex shrink-0 items-center gap-1 rounded-full bg-brand-50 px-3 py-1.5 text-caption font-medium text-text-brand transition-colors duration-150 hover:bg-brand-100"
        >
          View all
          <ArrowRightIcon className="size-3.5 transition-transform duration-200 group-hover:translate-x-0.5" />
        </Link>
      </div>

      {children.length ? (
        <ul className="grid min-h-0 grid-cols-2 content-start gap-1 overflow-y-auto overscroll-contain">
          {children.map((child) => (
            <li key={child.href}>
              <Link
                href={child.href}
                role="menuitem"
                onClick={onPick}
                className={cn(ROW, "group text-text-secondary hover:bg-bg-hover hover:text-text-primary")}
              >
                <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-bg-sunken text-text-tertiary transition-colors duration-150 group-hover:bg-brand-50 group-hover:text-text-brand">
                  <TagIcon className="size-3.5" />
                </span>
                <span className="truncate">{child.label}</span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 text-center">
          <span className="flex size-10 items-center justify-center rounded-full bg-bg-sunken text-text-tertiary">
            <TagIcon className="size-5" />
          </span>
          <p className="text-small text-text-secondary">No subcategories here yet.</p>
        </div>
      )}
    </div>
  );
}
