import { useEffect } from "react";
import type { MutableRefObject } from "react";

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

const topDialog = () => {
  const all = document.querySelectorAll<HTMLElement>('[role="dialog"]');
  return all.length ? all[all.length - 1] : null;
};

/**
 * Keeps Tab inside the dialog that holds `inside`: Modal shows the panel but does not trap focus itself.
 * Listens on this dialog only, and ignores keys from a dialog nested in it, so a modal
 * stacked on top keeps its own Tab order.
 * One gap the dialog's own listener cannot see: after a click on the backdrop or on the dialog's
 * plain text, focus sits on `body` and the key never reaches the dialog. The top-most dialog
 * catches that Tab on the document and pulls focus back to its first (Shift+Tab: last) control.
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
    const fromBody = (event: KeyboardEvent) => {
      if (event.key !== "Tab" || event.target !== document.body || topDialog() !== dialog) return;
      const items = [...dialog.querySelectorAll<HTMLElement>(FOCUSABLE)];
      if (items.length === 0) return;
      event.preventDefault();
      (event.shiftKey ? items[items.length - 1] : items[0]).focus();
    };
    dialog.addEventListener("keydown", onKey);
    document.addEventListener("keydown", fromBody);
    return () => {
      dialog.removeEventListener("keydown", onKey);
      document.removeEventListener("keydown", fromBody);
    };
  }, [inside]);
};
