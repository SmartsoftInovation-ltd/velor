"use client";

import { useEffect, useRef, type ReactNode } from "react";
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

/**
 * A full-height panel that slides in from the side over a dimmed page. Like
 * Modal it is a native <dialog> opened with showModal(): the browser traps
 * focus, closes on Escape and hands focus back to the control that opened it.
 * It renders in the top layer, so no ancestor (a blurred sticky header, say)
 * can clip it. Mount it to open it; `onClose` should unmount it.
 *
 * The panel pads its foot by the device's safe-area inset, so a footer pinned
 * to the bottom clears the home indicator on a notched phone.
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
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      // The panel covers the dialog box, so a click on the dialog itself is on the backdrop
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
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
        {children}
      </div>
    </dialog>
  );
}
