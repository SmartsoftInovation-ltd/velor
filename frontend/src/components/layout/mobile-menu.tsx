"use client";

import { useState } from "react";
import { usePathname } from "next/navigation";
import { Drawer } from "@/components/ui/drawer";
import { MenuIcon } from "@/components/ui/icons";
import { MobileMenuPanel } from "./mobile-menu-panel";

export function MobileMenu({ signedIn = false }: { signedIn?: boolean }) {
  const pathname = usePathname();
  // Holds the route the menu was opened on, so it is open only while the
  // shopper stays there: any navigation, by a link here or by Back, closes it.
  const [openedOn, setOpenedOn] = useState<string | null>(null);
  const open = openedOn === pathname;
  const close = () => setOpenedOn(null);

  return (
    <div className="lg:hidden">
      <button
        type="button"
        onClick={() => setOpenedOn(pathname)}
        aria-label="Open menu"
        aria-expanded={open}
        aria-haspopup="dialog"
        className="flex size-9 items-center justify-center rounded-full text-text-secondary transition-colors duration-200 ease-[var(--ease-hover)] hover:bg-bg-hover hover:text-text-primary sm:size-10"
      >
        <MenuIcon className="size-5" />
      </button>

      {/* A native dialog in the top layer: the header's backdrop blur would
          otherwise trap a fixed overlay inside the header's own box. */}
      {open ? (
        <Drawer label="Menu" onClose={close} size="narrow" tone="elevated">
          <MobileMenuPanel signedIn={signedIn} />
        </Drawer>
      ) : null}
    </div>
  );
}

