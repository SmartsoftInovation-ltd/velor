"use client";

import { CloseIcon } from "@/components/ui/icons";
import { cn } from "@/lib/cn";
import { useDrawerClose } from "./drawer";

/** The X in a drawer's header: slides the drawer out before it unmounts */
export function DrawerCloseButton({
  label,
  className,
  iconClassName = "size-5",
}: {
  label: string;
  className?: string;
  iconClassName?: string;
}) {
  const close = useDrawerClose();

  return (
    <button
      type="button"
      onClick={close}
      aria-label={label}
      className={cn(
        "flex size-10 items-center justify-center rounded-full text-text-secondary transition-[color,background-color,transform] duration-200 ease-[var(--ease-hover)] hover:rotate-90 hover:bg-bg-hover hover:text-text-primary",
        className,
      )}
    >
      <CloseIcon className={iconClassName} />
    </button>
  );
}
