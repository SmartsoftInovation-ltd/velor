"use client";

import { useEffect, useRef, type ReactNode } from "react";

/**
 * The phone's one-row strip of order chips. It scrolls sideways, so the order
 * picked by ?order= can sit past the right edge; on load the strip scrolls just
 * far enough to show it. From sm up the chips wrap and nothing scrolls.
 */
export function OrderChipRow({ children }: { children: ReactNode }) {
  const row = useRef<HTMLUListElement>(null);

  useEffect(() => {
    const list = row.current;
    const current = list?.querySelector<HTMLElement>('[aria-current="true"]');
    if (!list || !current || list.scrollWidth <= list.clientWidth) return;
    // scrollLeft, not scrollIntoView: that would also scroll the page vertically
    const chip = current.closest("li") ?? current;
    const end = chip.offsetLeft + chip.offsetWidth - list.offsetLeft;
    if (end > list.scrollLeft + list.clientWidth) list.scrollLeft = end - list.clientWidth + 16;
  }, [children]);

  return (
    <ul
      ref={row}
      className="-mx-4 flex gap-2 overflow-x-auto overscroll-x-contain px-4 pb-1 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 sm:pb-0"
    >
      {children}
    </ul>
  );
}
