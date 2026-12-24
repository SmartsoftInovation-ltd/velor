import { useEffect } from "react";
import type { MutableRefObject } from "react";

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Keeps Tab inside the dialog that holds `inside`: Modal shows the panel but does not trap focus itself.
 * Listens on this dialog only, and ignores keys from a dialog nested in it, so a modal
 * stacked on top keeps its own Tab order.
 */
export const useFocusTrap = (inside: MutableRefObject<HTMLElement | null>) => {
  useEffect(() => {
    const dialog = inside.current?.closest<HTMLElement>('[role="dialog"]');
    if (!dialog) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      const from = event.target instanceof Element ? event.target.closest('[role="dialog"]') : null;
      if (from !== dialog) return;
      const items = [...dialog.querySelectorAll<HTMLElement>(FOCUSABLE)];
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };
    dialog.addEventListener("keydown", onKey);
    return () => dialog.removeEventListener("keydown", onKey);
  }, [inside]);
};
