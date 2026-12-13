import { useLayoutEffect, useState, type RefObject } from "react";
import { useWindowVirtualizer } from "@tanstack/react-virtual";

type Options = {
  count: number;
  estimateSize: (index: number) => number;
  overscan?: number;
};

/**
 * A row virtualizer that scrolls with the page, the way Sales History does,
 * instead of inside a fixed-height box of its own. `listRef` is the element
 * the rows render in: its distance from the top of the document is the
 * `offset` every row position is measured from, so subtract it when placing
 * rows (`start - offset`). It is re-measured whenever the page's layout
 * changes, e.g. a filter panel above the list opening.
 */
export function useWindowListVirtualizer(listRef: RefObject<HTMLElement | null>, options: Options) {
  const [offset, setOffset] = useState(0);

  useLayoutEffect(() => {
    const measure = () => {
      const node = listRef.current;
      if (!node) return;
      const top = Math.round(node.getBoundingClientRect().top + window.scrollY);
      setOffset((current) => (current === top ? current : top));
    };
    measure();
    // Missing in some test environments (jsdom); resize events still apply
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(document.body);
    window.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [listRef]);

  const virtualizer = useWindowVirtualizer({ ...options, scrollMargin: offset });
  return { virtualizer, offset };
}
