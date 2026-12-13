"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ComponentType } from "react";
import { useDrawerClose } from "@/components/ui/drawer";
import { DrawerCloseButton } from "@/components/ui/drawer-close-button";
import { ChevronRightIcon } from "@/components/ui/icons";
import { PhoneIcon } from "@/components/ui/icons-footer";
import { BoxIcon, GridIcon, HomeIcon, SparkleIcon, TagIcon, UserIcon } from "@/components/ui/icons-nav";
import { BoltIcon } from "@/components/ui/icons-section";
import { cn } from "@/lib/cn";
import { NAV_LINKS } from "@/lib/nav-links";

// An icon per top-level link, so the list scans at a glance; others get none
const ICONS: Record<string, ComponentType<{ className?: string }>> = {
  "/": HomeIcon,
  "/shop": GridIcon,
  "/shop/new-arrivals": SparkleIcon,
  "/shop/offers": TagIcon,
  "/shop/limited-offers": BoltIcon,
  "/track-order": BoxIcon,
  "/contact": PhoneIcon,
};

/**
 * The mobile menu's contents. Inside the Drawer, so every control here can
 * slide it out (useDrawerClose) — a link to the page already open changes no
 * route, so nothing else would close it.
 */
export function MobileMenuPanel({ signedIn }: { signedIn: boolean }) {
  const close = useDrawerClose();
  const pathname = usePathname();

  return (
    <>
      <div className="flex items-center justify-between border-b border-border-subtle px-5 py-3">
        <p className="text-h3 font-semibold text-text-primary">Menu</p>
        <DrawerCloseButton label="Close menu" />
      </div>

      <nav aria-label="Menu" className="flex-1 overflow-y-auto overscroll-contain px-3 py-3">
        <ul className="drawer-stagger space-y-1">
          {NAV_LINKS.map((link) => {
            const Icon = ICONS[link.href];
            const active = link.href === pathname;
            return (
              <li key={link.href}>
                <Link
                  href={link.href}
                  onClick={close}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "group flex min-h-12 items-center gap-3 rounded-xl px-3 text-body font-medium transition-colors duration-150",
                    active ? "bg-brand-50 text-text-brand" : "text-text-primary hover:bg-bg-hover",
                  )}
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      "flex size-9 shrink-0 items-center justify-center rounded-lg transition-colors duration-150 [&>svg]:size-[18px]",
                      active ? "bg-brand-500 text-on-brand" : "bg-bg-sunken text-text-secondary group-hover:text-text-primary",
                    )}
                  >
                    {Icon ? <Icon /> : null}
                  </span>
                  <span className="min-w-0 flex-1 truncate">{link.label}</span>
                  <ChevronRightIcon className="size-4 shrink-0 text-text-tertiary transition-transform duration-200 ease-out group-hover:translate-x-0.5" />
                </Link>
                {link.children ? (
                  <div className="mt-1 ml-[1.875rem] flex flex-col border-l border-border-default pl-4">
                    {link.children.map((child) => (
                      <Link
                        key={child.href}
                        href={child.href}
                        onClick={close}
                        className="flex min-h-10 items-center rounded-md px-2 text-small text-text-secondary hover:bg-bg-hover hover:text-text-primary"
                      >
                        {child.label}
                      </Link>
                    ))}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      </nav>

      <div className="space-y-2 border-t border-border-subtle p-4">
        {/* The header's own Log in is hidden below sm */}
        <Link
          href={signedIn ? "/account" : "/sign-in"}
          onClick={close}
          className="flex h-11 items-center justify-center gap-2 rounded-xl bg-brand-500 text-body font-medium text-on-brand shadow-brand transition-colors duration-200 ease-[var(--ease-hover)] hover:bg-brand-600"
        >
          <UserIcon className="size-4" />
          {signedIn ? "My account" : "Log in"}
        </Link>

        {signedIn ? null : (
          <Link
            href="/sign-up"
            onClick={close}
            className="flex h-11 items-center justify-center rounded-xl border border-border-default text-body font-medium text-text-primary transition-colors duration-200 ease-[var(--ease-hover)] hover:bg-bg-hover"
          >
            Create account
          </Link>
        )}
      </div>
    </>
  );
}
