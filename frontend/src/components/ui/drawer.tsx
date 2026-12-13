"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/cn";

// Complete class strings per option, so Tailwind sees every one of them
const SIDES = {
  right: "right-0 left-auto",
  left: "right-auto left-0",
} as const;

const SIZES = {
  /** The cart: room for a line's image, name and stepper */
  default: "w-[min(27rem,100vw)] max-w-none",
  /** Menus and filters: a column of links, with the page still showing beside it */
  narrow: "w-80 max-w-[88vw]",
} as const;

const TONES = {
  surface: "bg-bg-surface",
  elevated: "bg-bg-elevated",
} as const;

const DrawerCloseContext = createContext<() => void>(() => {});

/**
 * Closes the drawer around the caller with its slide-out, then calls the
 * drawer's own `onClose`. For close buttons inside the panel.
 */
export const useDrawerClose = () => useContext(DrawerCloseContext);

/**
 * A full-height panel that slides in from the side over a dimmed page. Like
 * Modal it is a native <dialog> opened with showModal(): the browser traps
 * focus, closes on Escape and hands focus back to the control that opened it.
 * It renders in the top layer, so no ancestor (a blurred sticky header, say)
 * can clip it. Mount it to open it; `onClose` should unmount it.
 *
 * The panel pads its foot by the device's safe-area inset, so a footer pinned
 * to the bottom clears the home indicator on a notched phone.
 *
 * Escape, a backdrop click and `useDrawerClose` play the slide-out before
 * `onClose`; unmounting the drawer directly (a route change) skips it.
 */
export function Drawer({
  label,
  onClose,
  side = "right",
  size = "default",
  tone = "surface",
  className,
  children,
}: {
  /** Names the drawer for a screen reader */
  label: string;
  onClose: () => void;
  side?: keyof typeof SIDES;
  size?: keyof typeof SIZES;
  tone?: keyof typeof TONES;
  className?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [closing, setClosing] = useState(false);

  const requestClose = useCallback(() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) onClose();
    else setClosing(true);
  }, [onClose]);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();
    return () => dialog.close();
  }, []);

  return (
    <dialog
      ref={ref}
      aria-label={label}
      data-side={side}
      data-closing={closing || undefined}
      onCancel={(event) => {
        event.preventDefault();
        requestClose();
      }}
      // The panel covers the dialog box, so a click on the dialog itself is on the backdrop
      onClick={(event) => {
        if (event.target === event.currentTarget) requestClose();
      }}
      // The slide-out is the dialog's own animation; the panel's do not count
      onAnimationEnd={(event) => {
        if (closing && event.target === event.currentTarget) onClose();
      }}
      className={cn(
        "drawer fixed inset-y-0 m-0 h-dvh max-h-none bg-transparent p-0 text-text-primary backdrop:bg-black/55",
        SIDES[side],
        SIZES[size],
      )}
    >
      <div
        className={cn(
          "flex h-full flex-col pb-[env(safe-area-inset-bottom)] shadow-xl",
          TONES[tone],
          className,
        )}
      >
        <DrawerCloseContext.Provider value={requestClose}>{children}</DrawerCloseContext.Provider>
      </div>
    </dialog>
  );
}
