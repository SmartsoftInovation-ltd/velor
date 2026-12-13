"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { useCart } from "@/components/cart/use-cart";
import { CartIcon } from "@/components/ui/icons";
import { GridIcon, HomeIcon, SearchIcon, UserIcon } from "@/components/ui/icons-nav";
import { cn } from "@/lib/cn";
import { HEADER_SEARCH_ID } from "./header-search";

/** Which routes light up each tab. Product pages belong to Shop. */
const isActive = {
  home: (path: string) => path === "/",
  shop: (path: string) => path.startsWith("/shop") || path.startsWith("/product/"),
  cart: (path: string) => path.startsWith("/cart") || path.startsWith("/checkout"),
  account: (path: string) => path.startsWith("/account"),
};

const TAB =
  "relative flex min-h-16 flex-col items-center justify-center gap-1 text-micro font-medium transition-colors duration-150 ease-out";

/**
 * The phone's thumb-reach navigation, below md. A fixed bar, so the (shop)
 * layout pairs it with a spacer of the same height, and the chat button and
 * toasts lift by --tab-bar-h (globals.css) to stay clear of it.
 *
 * Search is not a page: it focuses the header's search field, which is always
 * in view because the header is sticky.
 */
export function MobileTabBar({ signedIn = false }: { signedIn?: boolean }) {
  const pathname = usePathname();
  const { totals } = useCart();

  const focusSearch = () => {
    const field = document.getElementById(HEADER_SEARCH_ID);
    field?.focus();
  };

  return (
    <nav
      aria-label="Quick links"
      data-tab-bar
      className="fixed inset-x-0 bottom-0 z-30 border-t border-border-subtle bg-bg-surface/95 pb-[env(safe-area-inset-bottom)] shadow-[0_-4px_12px_-6px_rgb(28_25_23/0.12)] backdrop-blur-md md:hidden"
    >
      <ul className="grid grid-cols-5">
        <li>
          <TabLink href="/" label="Home" active={isActive.home(pathname)}>
            <HomeIcon />
          </TabLink>
        </li>
        <li>
          <TabLink href="/shop" label="Shop" active={isActive.shop(pathname)}>
            <GridIcon />
          </TabLink>
        </li>
        <li>
          <button type="button" onClick={focusSearch} className={cn(TAB, "w-full text-text-secondary")}>
            <span aria-hidden="true" className="[&>svg]:size-[22px]">
              <SearchIcon />
            </span>
            Search
          </button>
        </li>
        <li>
          <TabLink
            href="/cart"
            label="Cart"
            ariaLabel={`Cart, ${totals.count} items`}
            active={isActive.cart(pathname)}
            badge={totals.count}
          >
            <CartIcon />
          </TabLink>
        </li>
        <li>
          <TabLink
            href={signedIn ? "/account" : "/sign-in"}
            label={signedIn ? "Account" : "Log in"}
            active={isActive.account(pathname)}
          >
            <UserIcon />
          </TabLink>
        </li>
      </ul>
    </nav>
  );
}

function TabLink({
  href,
  label,
  ariaLabel,
  active,
  badge,
  children,
}: {
  href: string;
  label: string;
  ariaLabel?: string;
  active: boolean;
  badge?: number;
  children: ReactNode;
}) {
  return (
    <Link
      href={href}
      aria-label={ariaLabel}
      aria-current={active ? "page" : undefined}
      className={cn(TAB, active ? "text-text-brand" : "text-text-secondary hover:text-text-primary")}
    >
      {/* The active tab's marker: a short bar on the top edge */}
      {active ? <span aria-hidden="true" className="absolute top-0 h-0.5 w-8 rounded-b-full bg-brand-500" /> : null}
      <span aria-hidden="true" className="relative [&>svg]:size-[22px]">
        {children}
        {badge ? (
          <span className="absolute -top-1.5 -right-2.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-brand-500 px-1 text-micro font-semibold text-on-brand tabular ring-2 ring-bg-surface">
            {badge > 99 ? "99+" : badge}
          </span>
        ) : null}
      </span>
      {label}
    </Link>
  );
}
