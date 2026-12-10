"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Drawer } from "@/components/ui/drawer";
import { CloseIcon, MenuIcon } from "@/components/ui/icons";
import { UserIcon } from "@/components/ui/icons-nav";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { NAV_LINKS } from "@/lib/nav-links";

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
        className="flex size-10 items-center justify-center rounded-full text-text-secondary transition-colors duration-200 ease-[var(--ease-hover)] hover:bg-bg-hover hover:text-text-primary"
      >
        <MenuIcon className="size-5" />
      </button>

      {/* A native dialog in the top layer: the header's backdrop blur would
          otherwise trap a fixed overlay inside the header's own box. */}
      {open ? (
        <Drawer label="Menu" onClose={close} size="narrow" tone="elevated">
          <div className="flex justify-end px-4 pt-4">
            <button
              type="button"
              onClick={close}
              aria-label="Close menu"
              className="flex size-10 items-center justify-center rounded-full text-text-secondary transition-colors duration-200 ease-[var(--ease-hover)] hover:bg-bg-hover hover:text-text-primary"
            >
              <CloseIcon className="size-5" />
            </button>
          </div>

          <nav aria-label="Menu" className="flex flex-1 flex-col gap-1 overflow-y-auto overscroll-contain px-4 pt-2 pb-4">
            {NAV_LINKS.map((link) => (
              <div key={link.href}>
                <Link
                  href={link.href}
                  onClick={close}
                  className="flex min-h-11 items-center rounded-lg px-3 py-2 text-body font-medium text-text-primary transition-colors duration-150 hover:bg-bg-hover"
                >
                  {link.label}
                </Link>
                {link.children ? (
                  <div className="ml-3 flex flex-col border-l border-border-default pl-3">
                    {link.children.map((child) => (
                      <Link
                        key={child.href}
                        href={child.href}
                        onClick={close}
                        className="flex min-h-10 items-center rounded-md px-2 py-1.5 text-small text-text-secondary hover:bg-bg-hover hover:text-text-primary"
                      >
                        {child.label}
                      </Link>
                    ))}
                  </div>
                ) : null}
              </div>
            ))}
          </nav>

          <div className="space-y-2 border-t border-border-subtle p-4">
            {/* The header drops its own theme toggle below sm to fit one row */}
            <div className="flex items-center justify-between gap-3 sm:hidden">
              <span className="text-small font-medium text-text-secondary">Theme</span>
              <ThemeToggle />
            </div>

            {/* The header's own Log in is hidden below sm, so the drawer is
                the only way in on a phone. */}
            <Link
              href={signedIn ? "/account" : "/sign-in"}
              onClick={close}
              className="flex h-11 items-center justify-center gap-2 rounded-md bg-brand-500 text-body font-medium text-on-brand shadow-brand transition-colors duration-200 ease-[var(--ease-hover)] hover:bg-brand-600"
            >
              <UserIcon className="size-4" />
              {signedIn ? "My account" : "Log in"}
            </Link>

            {signedIn ? null : (
              <Link
                href="/sign-up"
                onClick={close}
                className="flex h-11 items-center justify-center rounded-md border border-border-default text-body font-medium text-text-primary transition-colors duration-200 ease-[var(--ease-hover)] hover:bg-bg-hover"
              >
                Create account
              </Link>
            )}
          </div>
        </Drawer>
      ) : null}
    </div>
  );
}
