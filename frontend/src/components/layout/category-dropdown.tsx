"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { ChevronDownIcon } from "@/components/ui/icons";
import { cn } from "@/lib/cn";
import type { NavLink } from "@/lib/nav-links";
import { NavIcon } from "./nav-icons";

// Matches w-56 on the panel; the gap keeps it off the viewport's edges
const PANEL_WIDTH = 224;
const EDGE = 8;

type Place = { top: number; left: number; maxHeight: number };

/** Under the trigger, slid back in from the right edge when it would overflow */
function placeUnder(trigger: HTMLElement): Place {
  const rect = trigger.getBoundingClientRect();
  const top = rect.bottom + EDGE;
  const left = Math.max(EDGE, Math.min(rect.left, window.innerWidth - PANEL_WIDTH - EDGE));
  return { top, left, maxHeight: Math.max(160, window.innerHeight - top - EDGE) };
}

/**
 * The nav's category menu. The nav scrolls sideways, and a scroll box clips
 * anything absolutely positioned inside it, so the panel is portalled to
 * <body> and placed with fixed coordinates measured from the trigger.
 */
export function CategoryDropdown({ link }: { link: NavLink }) {
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState<Place | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const openNow = () => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    setOpen(true);
  };
  const closeSoon = () => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    closeTimer.current = setTimeout(() => setOpen(false), 120);
  };

  const measure = useCallback(() => {
    if (triggerRef.current) setPlace(placeUnder(triggerRef.current));
  }, []);

  // Measured before paint, so the panel never flashes at a stale spot
  useLayoutEffect(() => {
    if (open) measure();
  }, [open, measure]);

  // While open: follow the trigger as the page or the nav scrolls, and close
  // on Escape (focus returns to the trigger).
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      triggerRef.current?.focus();
    };
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
      window.removeEventListener("keydown", onKey);
    };
  }, [open, measure]);

  useEffect(() => () => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
  }, []);

  return (
    <div className="relative" onMouseEnter={openNow} onMouseLeave={closeSoon}>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        onKeyDown={(event) => {
          // The panel lives at the end of <body>, so Tab is steered into it by hand
          if (event.key !== "Tab" || event.shiftKey || !open) return;
          const first = panelRef.current?.querySelector<HTMLElement>("a");
          if (!first) return;
          event.preventDefault();
          first.focus();
        }}
        aria-expanded={open}
        aria-haspopup="true"
        data-nav-item
        className={cn(
          "flex items-center gap-2 rounded-full px-4 py-2 text-small font-medium whitespace-nowrap transition-colors duration-200 ease-[var(--ease-hover)]",
          "relative z-1 outline-none focus-visible:ring-2 focus-visible:ring-brand-500/40",
          open ? "text-text-primary" : "text-text-secondary",
        )}
      >
        <NavIcon href={link.href} className="size-[18px] shrink-0" />
        {link.label}
        <ChevronDownIcon
          className={cn(
            "size-4 transition-transform duration-200 ease-[var(--ease-hover)]",
            open && "rotate-180",
          )}
        />
      </button>
      {open && place
        ? createPortal(
            <div
              ref={panelRef}
              role="menu"
              onKeyDown={(event) => {
                // Leaving the panel by keyboard hands focus back to the trigger
                if (event.key !== "Tab") return;
                const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>("a"));
                const edge = event.shiftKey ? items[0] : items[items.length - 1];
                if (document.activeElement !== edge) return;
                event.preventDefault();
                setOpen(false);
                triggerRef.current?.focus();
              }}
              onMouseEnter={openNow}
              onMouseLeave={closeSoon}
              style={place}
              className="fixed z-40 w-56 overflow-y-auto overscroll-contain rounded-xl border border-border-subtle bg-bg-elevated p-2 shadow-lg"
            >
              {link.children?.map((child) => (
                <Link
                  key={child.href}
                  href={child.href}
                  role="menuitem"
                  onClick={() => setOpen(false)}
                  className="block rounded-lg px-3 py-2 text-small text-text-secondary transition-colors duration-150 hover:bg-bg-hover hover:text-text-primary"
                >
                  {child.label}
                </Link>
              ))}
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
