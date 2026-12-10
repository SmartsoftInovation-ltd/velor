"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { CloseIcon } from "@/components/ui/icons";

/**
 * A centred dialog over a dimmed page. It is a native <dialog> opened with
 * showModal(), so the browser traps focus, closes on Escape and hands focus
 * back to the control that opened it. Mount it to open it; `onClose` should
 * unmount it. Clicking the dimmed page closes it too.
 */
export function Modal({
  label,
  onClose,
  className,
  children,
}: {
  /** Names the dialog for a screen reader */
  label: string;
  onClose: () => void;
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
      // Escape: the parent unmounts the dialog, which closes it
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      // The dialog box is covered by its panel, so a click that lands on the
      // dialog itself is a click on the backdrop
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      className="modal m-auto max-h-[calc(100dvh-2rem)] w-[min(56rem,calc(100vw-2rem))] max-w-none overflow-visible bg-transparent p-0 text-text-primary backdrop:bg-black/55"
    >
      <div className="relative max-h-[calc(100dvh-2rem)] overflow-y-auto overscroll-contain rounded-xl bg-bg-surface shadow-xl">
        {/* A zero-height sticky row: it takes no room in the layout, and the
            button hanging out of it stays in the corner however far a long
            panel scrolls. It sits outside the padded body, so `className`
            padding never shifts it. */}
        <div className="sticky top-0 z-10 flex h-0 justify-end">
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="mt-3 mr-3 flex size-10 shrink-0 items-center justify-center rounded-full bg-bg-sunken text-text-secondary transition-colors duration-150 hover:bg-bg-hover hover:text-text-primary"
          >
            <CloseIcon className="size-4" />
          </button>
        </div>
        <div className={className}>{children}</div>
      </div>
    </dialog>
  );
}
